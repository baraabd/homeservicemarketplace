// Public copy never enters the stylesheet. The renderer hashes these exact bytes for CSP.
export const neighborhoodStyles = `
:root {
  --ink: #10243e;
  --muted: #435b75;
  --blue: #114f9f;
  --line: #dce6f0;
  --orange: #ff9a21;
  --radius: 1.35rem;
  color: var(--ink);
  font: 100%/1.85 "Cairo", system-ui, sans-serif;
  background: #fff;
  overflow-wrap: anywhere;
}
* { box-sizing: border-box }
body, p, h1, h2, ul, ol { margin: 0 }
ul, ol { list-style: none; padding: 0 }
h1, h2 { line-height: 1.45; text-wrap: balance; font-weight: 850 }
h1 { font-size: clamp(1.9rem, 3.5vw, 2.85rem) }
h2 { font-size: clamp(1.2rem, 2.6vw, 1.52rem); margin-block-end: .8rem }
a { color: var(--blue); font-weight: 700; text-decoration: none }
a:hover { text-decoration: underline; text-underline-offset: .27em }
a:focus-visible, summary:focus-visible { outline: 3px solid #104996; outline-offset: 3px }
header, main, footer { width: min(69rem, 92%); margin-inline: auto }
header, nav, nav ol, footer, .brand, .place, .cta, .links a { display: flex; align-items: center }
header, footer, nav, nav ol { flex-wrap: wrap }
header, footer { justify-content: space-between; gap: .3rem 1rem; padding-block: .9rem; border-bottom: 1px solid var(--line) }
.brand { gap: .45rem; color: var(--ink); font-size: 1.5rem; font-weight: 900 }
header nav, footer { gap: .3rem 1.3rem; font-size: .96rem }
header a, footer a, .crumbs a, .links a, summary { min-height: 44px; display: flex; align-items: center }
.crumbs { padding-block: .5rem; color: var(--muted); font-size: .91rem }
.crumbs li { display: flex; align-items: center }
.crumbs li + li::before {
  content: ""; width: .44rem; height: .44rem; border: solid #6c849b;
  border-width: 0 0 2px 2px; transform: rotate(45deg); margin-inline: .85rem;
}
.hero {
  display: grid; grid-template-columns: minmax(0, 1fr) 34%; align-items: center;
  background: linear-gradient(110deg, #d6ebff, #f1f7ff 58%);
  padding: clamp(1.4rem, 3.7vw, 3rem); gap: 1rem;
  border: 1px solid #d5e6f7; border-radius: 1.8rem; overflow: hidden;
}
.place { gap: .35rem; font-size: .99rem; color: var(--blue); font-weight: 750; margin-bottom: .5rem }
.lead { font-size: 1.1rem; color: #2f4968; margin-block-start: .72rem; max-width: 50ch; text-wrap: balance }
.art { position: relative; isolation: isolate; display: grid; place-items: center }
.art::before {
  content: ""; position: absolute; width: 82%; aspect-ratio: 1; border-radius: 50%;
  background: #fff9; box-shadow: 0 0 0 2.5rem #ffffff50, 0 0 0 5rem #ffffff32;
  z-index: -1;
}
.art img { display: block; width: min(100%, 20rem); height: auto }
.cta {
  width: fit-content; padding: .72rem 1.35rem; margin-top: 1.3rem; gap: 1.6rem;
  border-radius: 1rem; color: var(--ink); background: var(--orange);
  box-shadow: 0 4px 0 #de7523; font-weight: 850; justify-content: center;
}
.cta:hover { background: #ffb144; text-decoration: none }
.cta::after, .links a::after { content: "←"; font-size: 1.3em; line-height: 1 }
.layout { display: grid; grid-template-columns: minmax(0, 1.9fr) minmax(0, 1fr); gap: clamp(1rem, 4vw, 4rem); align-items: start; margin-block: 2rem }
.story p { font-size: 1.09rem; line-height: 2; white-space: pre-line }
.story p + p { margin-top: .9rem }
.tip, .price { padding: 1.25rem 1.4rem; border-radius: var(--radius); background: #f0f6fc }
.tip h2, .price h2 { font-size: 1.18rem; margin-bottom: .4rem }
.tip p + p { padding-block-start: .8rem; margin-top: .8rem; border-top: 1px solid #cdddea }
.price { margin-top: 1.4rem; background: #fff6e6; border-inline-start: .25rem solid var(--orange) }
.price small { display: block; color: #614a29; font-size: .91rem; margin-top: .55rem }
details { border-bottom: 1px solid var(--line); padding-block: .45rem }
summary { font-weight: 700; cursor: pointer; justify-content: space-between; gap: 1rem }
summary::-webkit-details-marker { display: none }
summary::after { content: "+"; color: var(--blue); font-size: 1.3rem }
details[open] summary::after { content: "−" }
details p { color: var(--muted); padding-block: .2rem .7rem }
.faq, .links { margin-top: 2rem }
.links ul { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(18rem, 100%), 1fr)); gap: .75rem }
.links a {
  justify-content: space-between; gap: .85rem; border: 1px solid var(--line);
  padding: .9rem 1.15rem; height: 100%; line-height: 1.65; border-radius: 1rem;
}
.links a:hover { background: #f1f7ff; border-color: #9ebbdf }
footer { margin-top: 3rem; border-top: 1px solid var(--line); border-bottom: 0 }
@media (max-width: 46rem) {
  header { gap: .25rem }
  .brand { font-size: 1.18rem; gap: .2rem }
  .brand img { width: 34px; height: 34px }
  header nav { gap: .85rem; font-size: .88rem }
  .crumbs { font-size: .85rem }
  /* The header already links home and to the cities directory. */
  .crumbs li:nth-child(-n+2), .crumbs li:nth-child(3)::before { display: none }
  .crumbs li + li::before { margin-inline: .63rem }
  .hero { display: block; position: relative; padding: 1.25rem; border-radius: var(--radius) }
  .art { position: absolute; inset-inline-end: 1rem; top: .65rem; width: 4.5rem }
  .art::before { box-shadow: none }
  .place { min-height: 4rem; padding-inline-end: 5rem; margin-bottom: .8rem }
  .lead, .story p { font-size: 1.02rem }
  .layout { grid-template-columns: 1fr; margin-top: 1.5rem }
  .cta { width: 100%; margin-top: 1rem }
}
@media screen and (max-width: 46rem) and (min-height: 24rem) {
  .request { padding-bottom: calc(5.8rem + env(safe-area-inset-bottom)) }
  .request a, .request summary { scroll-margin-block-end: calc(5.8rem + env(safe-area-inset-bottom)) }
  .action {
    position: fixed; inset-inline: 0; bottom: 0; z-index: 1;
    border-top: 1px solid var(--line); padding: .75rem 4% calc(.88rem + env(safe-area-inset-bottom));
    background: white;
  }
  .cta { margin: 0 }
}
`;
