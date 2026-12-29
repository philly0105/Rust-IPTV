//! The page's icons (Lucide, ISC licence) as path data, and the small reader
//! that turns it into segments for Direct2D.

/// An icon in a 24 x 24 box. `/` parts the elements of its SVG.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Icon {
    Play,
    Pause,
    RotateCcw,
    RotateCw,
    SkipBack,
    SkipForward,
    VolumeX,
    Volume1,
    Volume2,
    Ellipsis,
    Maximize,
    Minimize,
    ChevronLeft,
    ChevronRight,
    ChevronUp,
    Search,
    Pip,
    BookmarkPlus,
    BookmarkCheck,
    Heart,
    CircleDot,
    Captions,
    CaptionsOff,
    Clock,
    Rows,
    Clapperboard,
    Film,
    ArrowLeftRight,
}

impl Icon {
    pub fn data(self) -> &'static str {
        match self {
            Self::Play => "M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z",
            Self::Pause => "M15 3h3a1 1 0 0 1 1 1v16a1 1 0 0 1 -1 1h-3a1 1 0 0 1 -1 -1v-16a1 1 0 0 1 1 -1Z/M6 3h3a1 1 0 0 1 1 1v16a1 1 0 0 1 -1 1h-3a1 1 0 0 1 -1 -1v-16a1 1 0 0 1 1 -1Z",
            Self::RotateCcw => "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8/M3 3v5h5",
            Self::RotateCw => "M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8/M21 3v5h-5",
            Self::SkipBack => "M17.971 4.285A2 2 0 0 1 21 6v12a2 2 0 0 1-3.029 1.715l-9.997-5.998a2 2 0 0 1-.003-3.432z/M3 20V4",
            Self::SkipForward => "M21 4v16/M6.029 4.285A2 2 0 0 0 3 6v12a2 2 0 0 0 3.029 1.715l9.997-5.998a2 2 0 0 0 .003-3.432z",
            Self::VolumeX => "M11 4.702a.7.7 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.7.7 0 0 0 11 19.298z/m16.5 14.5 5-5/m16.5 9.5 5 5",
            Self::Volume1 => "M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z/M16 9a5 5 0 0 1 0 6",
            Self::Volume2 => "M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z/M16 9a5 5 0 0 1 0 6/M19.364 18.364a9 9 0 0 0 0-12.728",
            Self::Ellipsis => "M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0Z/M18 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0Z/M4 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0Z",
            Self::Maximize => "M8 3H5a2 2 0 0 0-2 2v3/M21 8V5a2 2 0 0 0-2-2h-3/M3 16v3a2 2 0 0 0 2 2h3/M16 21h3a2 2 0 0 0 2-2v-3",
            Self::Minimize => "M8 3v3a2 2 0 0 1-2 2H3/M21 8h-3a2 2 0 0 1-2-2V3/M3 16h3a2 2 0 0 1 2 2v3/M16 21v-3a2 2 0 0 1 2-2h3",
            Self::ChevronLeft => "m15 18-6-6 6-6",
            Self::ChevronRight => "m9 18 6-6-6-6",
            Self::ChevronUp => "m18 15-6-6-6 6",
            Self::Search => "m21 21-4.34-4.34/M3 11a8 8 0 1 0 16 0a8 8 0 1 0 -16 0Z",
            Self::Pip => "M21 9V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10c0 1.1.9 2 2 2h4/M14 13h6a2 2 0 0 1 2 2v3a2 2 0 0 1 -2 2h-6a2 2 0 0 1 -2 -2v-3a2 2 0 0 1 2 -2Z",
            Self::BookmarkPlus => "M12 7v6/M15 10H9/M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z",
            Self::BookmarkCheck => "M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z/m9 10 2 2 4-4",
            Self::Heart => "M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5",
            Self::CircleDot => "M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0Z/M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0Z",
            Self::Captions => "M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-10a2 2 0 0 1 2 -2Z/M7 15h4M15 15h2M7 11h2M13 11h4",
            Self::CaptionsOff => "M10.5 5H19a2 2 0 0 1 2 2v8.5/M17 11h-.5/M19 19H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2/m2 2 20 20/M7 11h4/M7 15h2.5",
            Self::Clock => "M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0Z/M12 6v6l4 2",
            Self::Rows => "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2Z/M3 12h18",
            Self::Clapperboard => "m12.296 3.464 3.02 3.956/M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3z/M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z/m6.18 5.276 3.1 3.899",
            Self::Film => "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2Z/M7 3v18/M3 7.5h4/M3 12h18/M3 16.5h4/M17 3v18/M17 7.5h4/M17 16.5h4",
            Self::ArrowLeftRight => "M8 3 4 7l4 4/M4 7h16/m16 21 4-4-4-4/M20 17H4",
        }
    }
}

/// A piece of a path, in absolute coordinates.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Seg {
    Move(f32, f32),
    Line(f32, f32),
    Cubic([f32; 6]),
    Arc {
        r: f32,
        large: bool,
        sweep: bool,
        x: f32,
        y: f32,
    },
    Close,
}

/// Reads the path data above: `M L H V C A Z`, absolute and relative, with
/// round arcs. Not a general SVG reader; the test reads every icon.
pub fn segments(data: &str) -> Vec<Seg> {
    let mut out = Vec::new();
    for element in data.split('/') {
        let mut p = Reader(element.as_bytes());
        let (mut x, mut y, mut sx, mut sy) = (0.0, 0.0, 0.0, 0.0);
        let mut cmd = b'M';
        while let Some(next) = p.peek() {
            if next.is_ascii_alphabetic() {
                cmd = next;
                p.0 = &p.0[1..];
            }
            // Relative coordinates start at the current point.
            let (ox, oy) = if cmd.is_ascii_lowercase() {
                (x, y)
            } else {
                (0.0, 0.0)
            };
            match cmd.to_ascii_uppercase() {
                b'M' => {
                    (x, y) = (ox + p.number(), oy + p.number());
                    (sx, sy) = (x, y);
                    out.push(Seg::Move(x, y));
                    // Further pairs are lines.
                    cmd = if cmd == b'm' { b'l' } else { b'L' };
                }
                b'L' => {
                    (x, y) = (ox + p.number(), oy + p.number());
                    out.push(Seg::Line(x, y));
                }
                b'H' => {
                    x = ox + p.number();
                    out.push(Seg::Line(x, y));
                }
                b'V' => {
                    y = oy + p.number();
                    out.push(Seg::Line(x, y));
                }
                b'C' => {
                    let mut c = [0.0; 6];
                    for pair in c.chunks_mut(2) {
                        pair[0] = ox + p.number();
                        pair[1] = oy + p.number();
                    }
                    (x, y) = (c[4], c[5]);
                    out.push(Seg::Cubic(c));
                }
                b'A' => {
                    let r = p.number();
                    let (_ry, _rotation) = (p.number(), p.number());
                    let (large, sweep) = (p.flag(), p.flag());
                    (x, y) = (ox + p.number(), oy + p.number());
                    out.push(Seg::Arc {
                        r,
                        large,
                        sweep,
                        x,
                        y,
                    });
                }
                _ => {
                    (x, y) = (sx, sy);
                    out.push(Seg::Close);
                }
            }
        }
    }
    out
}

struct Reader<'a>(&'a [u8]);

impl Reader<'_> {
    fn peek(&mut self) -> Option<u8> {
        while let [b' ' | b',', rest @ ..] = self.0 {
            self.0 = rest;
        }
        self.0.first().copied()
    }

    /// `.5.5` and `1-2` are two numbers each.
    fn number(&mut self) -> f32 {
        self.peek();
        let mut dot = false;
        let len = self
            .0
            .iter()
            .enumerate()
            .take_while(|(i, c)| match c {
                b'-' => *i == 0,
                b'.' => !std::mem::replace(&mut dot, true),
                c => c.is_ascii_digit(),
            })
            .count();
        let (number, rest) = self.0.split_at(len);
        self.0 = rest;
        std::str::from_utf8(number)
            .ok()
            .and_then(|n| n.parse().ok())
            .unwrap_or(0.0)
    }

    /// An arc's flags may stand without a space after them.
    fn flag(&mut self) -> bool {
        let on = self.peek() == Some(b'1');
        self.0 = self.0.get(1..).unwrap_or_default();
        on
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compact_path_data_reads_as_absolute_segments() {
        assert_eq!(
            segments("M2 3h5v-1.5l.5.5zm1 1 2 2"),
            [
                Seg::Move(2.0, 3.0),
                Seg::Line(7.0, 3.0),
                Seg::Line(7.0, 1.5),
                Seg::Line(7.5, 2.0),
                Seg::Close,
                Seg::Move(3.0, 4.0),
                Seg::Line(5.0, 6.0),
            ]
        );
        assert_eq!(
            segments("M9 5a2 2 0 01-1-.5"),
            [
                Seg::Move(9.0, 5.0),
                Seg::Arc {
                    r: 2.0,
                    large: false,
                    sweep: true,
                    x: 8.0,
                    y: 4.5
                },
            ]
        );
        // Each element starts afresh, so a leading `m` is absolute.
        assert_eq!(segments("M5 5h1/m1 1h1")[2], Seg::Move(1.0, 1.0));
    }

    #[test]
    fn every_icon_stays_in_its_box() {
        for icon in ALL {
            let segs = segments(icon.data());
            assert!(segs.len() > 1, "{icon:?}");
            for seg in segs {
                let (x, y) = match seg {
                    Seg::Move(x, y) | Seg::Line(x, y) | Seg::Arc { x, y, .. } => (x, y),
                    Seg::Cubic(c) => (c[4], c[5]),
                    Seg::Close => continue,
                };
                let inside = |v: f32| (1.0..=23.0).contains(&v);
                assert!(inside(x) && inside(y), "{icon:?} {seg:?}");
            }
        }
    }

    const ALL: [Icon; 28] = [
        Icon::Play,
        Icon::Pause,
        Icon::RotateCcw,
        Icon::RotateCw,
        Icon::SkipBack,
        Icon::SkipForward,
        Icon::VolumeX,
        Icon::Volume1,
        Icon::Volume2,
        Icon::Ellipsis,
        Icon::Maximize,
        Icon::Minimize,
        Icon::ChevronLeft,
        Icon::ChevronRight,
        Icon::ChevronUp,
        Icon::Search,
        Icon::Pip,
        Icon::BookmarkPlus,
        Icon::BookmarkCheck,
        Icon::Heart,
        Icon::CircleDot,
        Icon::Captions,
        Icon::CaptionsOff,
        Icon::Clock,
        Icon::Rows,
        Icon::Clapperboard,
        Icon::Film,
        Icon::ArrowLeftRight,
    ];
}
