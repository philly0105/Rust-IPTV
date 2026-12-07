/** Group names for the group filter's bench and render test. */

const TAGS = ['US', 'UK', 'CA', 'DE', 'FR', 'ES', 'IT', 'PT', 'NL', 'GR', 'TR', 'AR', 'IN', 'PK', 'EX-YU', 'LATAM', 'CARIB', 'AF'];
const KINDS = ['SPORTS', 'NEWS', 'Movies', 'Kids', 'Música', 'Documentales', 'Entertainment', 'PPV EVENTS', 'Séries', 'Regional'];
const DECOR = ['', ' ᴴᴰ', ' ᴿᴬᵂ', ' FHD', ' 4K', ' ⁶⁰ᶠᵖˢ'];

/** `n` group names as big international playlists write them ("US| SPORTS ᴴᴰ 12", "[DE] Movies", "⚽ GR| SPORTS"). */
export function groupNames(n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const tag = TAGS[i % TAGS.length]!;
    const kind = KINDS[(i * 7) % KINDS.length]!;
    const decor = DECOR[(i * 3) % DECOR.length]!;
    switch (i % 5) {
      case 0:
        out.push(`${tag}| ${kind}${decor} ${i}`);
        break;
      case 1:
        out.push(`${tag}: ${kind} ${i}`);
        break;
      case 2:
        out.push(`[${tag}] ${kind}${decor} ${i}`);
        break;
      case 3:
        out.push(`⚽ ${tag} | ${kind} ${i}`);
        break;
      default:
        out.push(`${kind} ${i}${decor}`);
    }
  }
  return out;
}
