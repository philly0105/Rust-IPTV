//! Property test for the segment plan: operation sequences of the
//! coordinator, workers and writer of a two-source run, against the real
//! [`Plan`] and [`writer::apply`]. After every step the plan covers the
//! file exactly once, and every recorded byte was written at its place by
//! the source its segment names; driven to the end, the file is complete.

use super::*;
use parking_lot::Mutex;
use proptest::prelude::*;
use std::collections::{BTreeMap, VecDeque};

const MIB: i64 = 1024 * 1024;

/// Which source last wrote each byte of the file, as disjoint intervals
/// keyed by their start.
#[derive(Default)]
struct Owners(BTreeMap<i64, (i64, u16)>);

impl Owners {
    fn paint(&mut self, a: i64, b: i64, src: u16) {
        if a >= b {
            return;
        }
        let hit: Vec<(i64, (i64, u16))> = self
            .0
            .iter()
            .filter(|(s, (e, _))| **s < b && *e > a)
            .map(|(s, v)| (*s, *v))
            .collect();
        for (s, (e, t)) in hit {
            self.0.remove(&s);
            if s < a {
                self.0.insert(s, (a, t));
            }
            if e > b {
                self.0.insert(b, (e, t));
            }
        }
        self.0.insert(a, (b, src));
    }

    /// Whether `src` wrote every byte of `a..b`.
    fn wrote(&self, a: i64, b: i64, src: u16) -> bool {
        let mut at = a;
        while at < b {
            match self.0.range(..=at).next_back() {
                Some((_, (e, t))) if *e > at && *t == src => at = *e,
                _ => return false,
            }
        }
        true
    }
}

/// The `.part`: records who wrote where, and can let a worker pick a
/// segment while the write runs (the plan unlocked), as the coordinator
/// may.
struct Part<'a> {
    owners: &'a mut Owners,
    src: u16,
    plan: &'a Mutex<Plan>,
    pick: Option<(u16, bool)>,
    picked: Option<(usize, u16)>,
}

impl writer::Sink for Part<'_> {
    fn write_at(&mut self, buf: &[u8], at: u64) -> io::Result<()> {
        let at = i64::try_from(at).unwrap();
        self.owners
            .paint(at, at + i64::try_from(buf.len()).unwrap(), self.src);
        if let Some((src, validated)) = self.pick.take() {
            self.picked = self.plan.lock().pick(src, validated).map(|i| (i, src));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy)]
struct Worker {
    seg: usize,
    epoch: u64,
    sent: i64,
    src: u16,
}

#[derive(Debug, Clone)]
enum Op {
    Pick(u16, bool),
    /// A worker hands its next bytes to the writer.
    Hand(usize, i64),
    /// The writer's queue was full when the worker was retired: the bytes
    /// never reach it, and the worker ends.
    FailHand(usize, i64),
    /// The writer applies its oldest block.
    Write,
    /// The same, with a pick while the write runs.
    WritePicking(u16, bool),
    Retire(usize),
    /// A mismatch discards a segment's bytes.
    Reset(usize),
    /// A worker that wrote nothing was refused, and its segment goes back
    /// to the running segment before it.
    Refused(usize),
}

fn op() -> impl Strategy<Value = Op> {
    let len = prop_oneof![1i64..=2 * MIB, Just(writer::BLOCK as i64)];
    prop_oneof![
        3 => (0u16..2, any::<bool>()).prop_map(|(s, v)| Op::Pick(s, v)),
        8 => (any::<usize>(), len.clone()).prop_map(|(w, n)| Op::Hand(w, n)),
        1 => (any::<usize>(), len).prop_map(|(w, n)| Op::FailHand(w, n)),
        6 => Just(Op::Write),
        1 => (0u16..2, any::<bool>()).prop_map(|(s, v)| Op::WritePicking(s, v)),
        1 => any::<usize>().prop_map(Op::Retire),
        1 => any::<usize>().prop_map(Op::Reset),
        1 => any::<usize>().prop_map(Op::Refused),
    ]
}

struct Run {
    plan: Mutex<Plan>,
    owners: Owners,
    workers: Vec<Worker>,
    queue: VecDeque<(writer::Block, u16)>,
}

impl Run {
    fn start(&mut self, picked: Option<(usize, u16)>) {
        if let Some((seg, src)) = picked {
            let p = self.plan.lock();
            self.workers.push(Worker {
                seg,
                epoch: p.epoch[seg],
                sent: p.ranges.segments[seg].pos,
                src,
            });
        }
    }

    fn retire(&mut self, w: usize) {
        let worker = self.workers.swap_remove(w);
        self.plan.lock().taken[worker.seg] = false;
    }

    /// What the worker loop does with `len` more bytes: stops on a reset
    /// or at the end, else hands them on (`hand`), or fails to.
    fn hand(&mut self, w: usize, len: i64, handed: bool) {
        let worker = self.workers[w];
        let (end, epoch) = {
            let p = self.plan.lock();
            (p.ranges.segments[worker.seg].end, p.epoch[worker.seg])
        };
        let len = len.min(end - worker.sent);
        if epoch != worker.epoch || len <= 0 {
            self.retire(w);
            return;
        }
        let mut p = self.plan.lock();
        if p.epoch[worker.seg] == worker.epoch {
            p.queued[worker.seg] = p.queued[worker.seg].max(worker.sent + len);
        }
        if handed {
            drop(p);
            self.queue.push_back((
                writer::Block {
                    seg: worker.seg,
                    at: worker.sent,
                    epoch: worker.epoch,
                    data: vec![0; usize::try_from(len).unwrap()],
                },
                worker.src,
            ));
            self.workers[w].sent += len;
        } else {
            if p.epoch[worker.seg] == worker.epoch && p.queued[worker.seg] == worker.sent + len {
                p.queued[worker.seg] = worker.sent;
            }
            drop(p);
            self.retire(w);
        }
    }

    fn write(&mut self, pick: Option<(u16, bool)>) {
        let Some((block, src)) = self.queue.pop_front() else {
            return;
        };
        let mut part = Part {
            owners: &mut self.owners,
            src,
            plan: &self.plan,
            pick,
            picked: None,
        };
        writer::apply(&mut part, &self.plan, &block).unwrap();
        let picked = part.picked;
        self.start(picked);
    }

    fn check(&self) -> Result<(), TestCaseError> {
        let p = self.plan.lock();
        prop_assert!(p.ranges.is_consistent(), "{:?}", p.ranges.segments);
        for (i, s) in p.ranges.segments.iter().enumerate() {
            prop_assert!(p.queued[i] >= s.pos, "segment {i}: queued behind pos");
            prop_assert!(
                self.owners.wrote(s.start, s.pos, s.src),
                "segment {i} {s:?}: bytes not written by its source"
            );
            let workers = self.workers.iter().filter(|w| w.seg == i).count();
            prop_assert!(workers <= 1, "segment {i}: two workers");
            prop_assert_eq!(p.taken[i], workers == 1, "segment {}", i);
        }
        Ok(())
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(512))]

    #[test]
    fn segments_cover_the_file_once_and_complete(
        total in 8 * MIB..48 * MIB,
        offset_share in 0u32..=100,
        ops in prop::collection::vec(op(), 1..150),
    ) {
        let offset = total * i64::from(offset_share) / 100;
        let mut ranges = Ranges::new(
            total,
            SegSource { copy: None, validator: Some("\"e\"".into()) },
            offset,
        );
        ranges.sources.push(SegSource {
            copy: Some(CopyRef::new(
                crate::model::ItemRef::new("b", crate::model::ContentType::Movie, "7"),
                None,
            )),
            validator: None,
        });
        let mut run = Run {
            plan: Mutex::new(Plan::new(ranges)),
            owners: Owners::default(),
            workers: Vec::new(),
            queue: VecDeque::new(),
        };
        run.owners.paint(0, offset, 0);
        run.check()?;
        for op in ops {
            match op {
                Op::Pick(src, validated) => {
                    let picked = run.plan.lock().pick(src, validated).map(|i| (i, src));
                    run.start(picked);
                }
                Op::Hand(w, len) if !run.workers.is_empty() => {
                    run.hand(w % run.workers.len(), len, true);
                }
                Op::FailHand(w, len) if !run.workers.is_empty() => {
                    run.hand(w % run.workers.len(), len, false);
                }
                Op::Write => run.write(None),
                Op::WritePicking(src, validated) => run.write(Some((src, validated))),
                Op::Retire(w) if !run.workers.is_empty() => run.retire(w % run.workers.len()),
                Op::Reset(i) => {
                    let mut p = run.plan.lock();
                    let i = i % p.ranges.segments.len();
                    p.reset(i);
                }
                Op::Refused(w) if !run.workers.is_empty() => {
                    let w = w % run.workers.len();
                    let seg = run.workers[w].seg;
                    let fresh = {
                        let p = run.plan.lock();
                        let gone = p.ranges.segments[seg];
                        gone.pos == gone.start && p.queued[seg] == gone.start
                    };
                    if fresh && run.workers[w].sent == run.plan.lock().ranges.segments[seg].start {
                        run.retire(w);
                        let mut p = run.plan.lock();
                        let gone = p.ranges.segments[seg];
                        let open_ended = run
                            .workers
                            .iter()
                            .map(|w| w.seg)
                            .find(|o| p.ranges.segments[*o].end == gone.start);
                        if let Some(o) = open_ended {
                            p.ranges.segments[o].end = gone.end;
                            p.ranges.segments[seg].end = gone.start;
                        }
                    }
                }
                _ => {}
            }
            run.check()?;
        }
        // Every worker ends and the writer drains; then one connection
        // fetches whatever is left.
        while !run.workers.is_empty() {
            run.retire(0);
        }
        while !run.queue.is_empty() {
            run.write(None);
        }
        run.check()?;
        for _ in 0..10_000 {
            let picked = run.plan.lock().pick(0, true).map(|i| (i, 0));
            if picked.is_none() {
                break;
            }
            run.start(picked);
            while !run.workers.is_empty() {
                run.hand(0, writer::BLOCK as i64, true);
                run.write(None);
            }
            run.check()?;
        }
        let p = run.plan.lock();
        prop_assert!(p.ranges.complete(), "{:?} queued {:?}", p.ranges.segments, p.queued);
        prop_assert_eq!(p.ranges.done(), total);
    }
}
