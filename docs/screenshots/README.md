# Screenshots

The README shows these images. The current set was captured on 2026-12-24 from the production web build, with the server connected to a sample provider that serves only invented channels, programmes, movies and shows. Retake them whenever the interface changes enough that the README would mislead.

| File | Screen | Used in |
| --- | --- | --- |
| `home.webp` | Home: one title over its picture, then Up next and the first rows | README, top |
| `live.webp` | Live: the channel watched last over its picture, the tools, and channels by group | README, Live TV and the guide |
| `guide.webp` | The guide: the chosen programme over its picture, the grid under it with the line for now | README, Live TV and the guide |
| `game-day.webp` | Game Day: a live game with its score, the other games on now, and match-up cards | README, Follow your teams on Game Day |
| `movie-detail.webp` | A movie's page: the title over its picture, with Resume, Start over and My List, and more like it | README, Movies and shows |
| `sources.webp` | Sources: an Xtream account, an M3U playlist and a Stalker portal | README, Quick start |
| `phone.webp` | Home on a phone (390 x 844), with the tabs at the foot | README, Remote and phones |

Desktop pictures are 1280 x 800 CSS pixels, the phone's 390 x 844, both at device scale factor 2, in the dark theme. Save them as WebP at quality 92: they are full of photos, and as PNG they would be seven times as large.

## Taking them again

Use made-up data only: no real provider, broadcaster, show or film, and nobody who can be recognised. `iptv-mock` (`pnpm mock`) needs two changes first. Its movies, series, posters and backdrops are invented, and its logos are generated initials. But its live channels carry real broadcaster names (BBC One, CNN International, Sky News, Sky Sports and others), and so does `fixtures/sample.m3u`. Its guide mixes invented programme titles with real ones such as Newsnight, Grand Designs and Tom & Jerry Classics. Before capturing, replace those names in `crates/iptv-mock/src/catalog.rs` (`CHANNELS`, `NEWS_SHOWS`, `SPORTS_SHOWS`, `ENT_SHOWS`) on a scratch branch. Renaming channels in the app (Rename in a channel's menu) fixes the channel names but not the programme titles that `live.webp` and `guide.webp` show.

Game Day asks ESPN, so its picture needs an invented answer too: `e2e/helpers/espn.ts` shows how a test gives one. The teams in `game-day.webp` do not exist.

For layout checks there is also `e2e/screens.spec.ts`, which captures the main screens against `iptv-mock` into `test-results/screens/` (see CONTRIBUTING.md).

## Photo credits

The sample artwork is made from photos under [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/), found through the [Open Images](https://storage.googleapis.com/openimages/web/index.html) dataset. All of them were cropped, enlarged and colour graded, and the posters carry a made-up title. The ones marked "retouched" also had logos, signs or noise removed. The photographers have nothing to do with this app.

| Photo | By | In | Retouched |
| --- | --- | --- | --- |
| [IMG\_9290](https://www.flickr.com/photos/23313207@N00/13418211635/) | Andrew K. Smith | `movie-detail` |  |
| [ASU 2011 Bonfire](https://www.flickr.com/photos/angelostateuniversity/6276253517) | Angelo State | `home`, `phone` |  |
| [Stars Rain over ALMA](https://www.flickr.com/photos/esoastronomy/17052175706) | European Southern Observatory | `home`, `live`, `movie-detail`, `phone` |  |
| [Budapest Parliament](https://www.flickr.com/photos/frans16611/13201473104/) | François Philipp | `guide` |  |
| [Santa Catalina Monastery street](https://www.flickr.com/photos/eye1/3188509087) | Ivan Mlinaric | `guide` |  |
| [The View.](https://www.flickr.com/photos/yakobusan/3836763010) | Jakob Montrasio | `guide` |  |
| [Port at Dusk](https://www.flickr.com/photos/118237534@N04/12668801894) | Kane Wang | `movie-detail` |  |
| [Constanta Harbour](https://www.flickr.com/photos/nick_moise/5352537442) | Moise Nicu | `home`, `guide`, `phone` |  |
| [Night view of the factory](https://www.flickr.com/photos/nakae/17453751202) | Nakae | `guide` |  |
| [GPN-2000-000897](https://www.flickr.com/photos/remix-man/3944400699) | NASA Remix Man | `home`, `phone` |  |
| [GPN-2000-001870](https://www.flickr.com/photos/remix-man/3944728081) | NASA Remix Man | `home`, `live`, `phone` |  |
| [Bangkok street restaurant](https://www.flickr.com/photos/oksidor/5165041490) | Oleg Sidorenko | `home`, `live`, `phone` | yes |
| [LHR](https://www.flickr.com/photos/paulrysz/9460283005) | Paul Rysz | `guide` | yes |
| [Iowa State Basketball Tournament](https://www.flickr.com/photos/tabor-roeder/16651785899) | Phil Roeder | `game-day` |  |
| [Sasha Radola Clay Hill](https://www.flickr.com/photos/skullycollins/3581761862) | Phillip Roberts | `home` | yes |
| [Ubåt "Utstein"](https://www.flickr.com/photos/redningsselskapet/7446941478) | Redningsselskapet | `movie-detail` | yes |
| [IMG\_6398](https://www.flickr.com/photos/sankaracs/8014997778) | Sankara Subramanian | `home`, `live`, `phone` |  |
| [Bassin d'Arcachon, Gironde, France - Image Picture Photography](https://www.flickr.com/photos/xavier33300/14477618256) | SuperCar-RoadTrip.fr | `movie-detail` |  |
| [New York Rain 3](https://www.flickr.com/photos/hisgett/4669030741) | Tony Hisgett | `movie-detail` | yes |
