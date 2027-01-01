// Fixed, hashed stylesheet. Editorial and sponsor inputs are never CSS.
export const readerStyle = `
*{box-sizing:border-box}
body{margin:0;color:#142d49;font:1.15rem/1.94 system-ui,sans-serif;overflow-wrap:anywhere}
main,nav,footer{width:min(54rem,92%);margin:auto}
nav,footer,.meta,.byline,.sponsor div,.actions{display:flex;align-items:center;gap:.8rem 1.2rem;flex-wrap:wrap}
nav,footer{min-height:4.7rem;border-bottom:1px solid #d5dfe9;font-size:1rem}
nav a:first-child{margin-inline-end:auto;display:inline-flex;align-items:center;gap:.45rem;color:#10243e;font-size:1.55rem;font-weight:900;text-decoration:none}
a{color:#174c95;text-underline-offset:.25rem;font-weight:700}
a:focus-visible{outline:3px solid #b34409;outline-offset:5px}
h1,h2,h3{line-height:1.5;text-wrap:balance}
h1{font-size:clamp(1.9rem,5vw,3rem);margin:.65rem 0 1rem}
h2{font-size:clamp(1.4rem,3vw,1.8rem);margin:2rem 0 .4rem}
.meta{padding-top:2rem}
.meta,.byline{font-size:.96rem;color:#4b617a}
.meta strong{padding:.12rem .85rem;background:#fff3dd;border-radius:20px;color:#83400c}
.intro{font-size:1.18rem;line-height:1.85;color:#354e6c;margin:0 0 1rem}
.cover{display:block;width:100%;height:auto;aspect-ratio:2/1;object-fit:cover;border-radius:1.3rem;margin:1.6rem 0}
.cover.illustrated{aspect-ratio:auto 5/3}
.story,.actions{max-width:40rem;margin-inline:auto}
.story p{white-space:pre-line;margin:1.2rem 0}
.story figure{margin:2rem 0}
.story figure img{display:block;width:100%;height:auto;border-radius:1rem}
.story figcaption{margin-top:.6rem;font-size:.95rem;line-height:1.7;color:#4b617a}
.story .source a{display:inline-block;padding-block:.4rem;font-size:1rem}
.sponsor{margin:2.4rem 0;padding:1.5rem;background:#f2f6fb;border:1px solid #c8d6e5;border-radius:1.15rem}
.sponsor small{font-weight:750;color:#414e60}
.story .sponsor p{font-size:1.25rem;font-weight:650;margin:.65rem 0 1.1rem}
.sponsor bdi[dir=ltr]{font-size:.9rem;color:#405268;overflow-wrap:anywhere}
.action{display:inline-block;background:#124a94;color:white;padding:.65rem 1.3rem;border-radius:.9rem;text-decoration:none;font-size:1rem}
.actions{justify-content:space-between;margin-block:2rem;border-top:1px solid #d5dfe9;padding-top:1.5rem}
.actions a{min-height:44px;font-size:1rem}
section>ol{padding-inline-start:3.2rem;margin:.7rem 0 2rem;font-size:1.04rem}
section>ol li{border-bottom:1px solid #d5dfe9}
section>ol li::marker{font-weight:600;color:#52647a;font-variant-numeric:tabular-nums}
section>ol a{display:block;min-height:44px;padding:.65rem .5rem;line-height:1.75;text-decoration:none}
section>ol a:hover{background:#edf5ff;text-decoration:underline}
.topics{display:flex;flex-wrap:wrap;list-style:none;padding:0;gap:.75rem}
.topics a{display:block;min-height:44px;padding:.45rem 1rem;border-radius:.9rem;background:#edf5ff;font-size:1rem}
.topics a:hover{background:#dcecff}
.related{margin:2rem 0;list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(14rem,100%),1fr));gap:1rem}
.related a{display:block;padding:1.15rem;color:#172e47;border:1px solid #d5dfe9;border-radius:1rem;font-weight:750;line-height:1.65}
.related a:hover{background:#f2f6fb}
.older{display:block;margin-top:2rem;padding-block:1rem;border-top:1px solid #d5dfe9}
.older span{display:block;font-size:.95rem;color:#4b617a}
footer{justify-content:space-between;margin-top:3rem;padding-block:1.4rem;border-top:1px solid #d5dfe9}
@media(max-width:540px){nav{gap:.65rem;font-size:.94rem}nav a:first-child{font-size:1.24rem}.cover{aspect-ratio:1.46}.sponsor{padding:1rem}.actions{align-items:flex-start;flex-direction:column}.meta,.byline{gap:.35rem .85rem}.story{font-size:1.09rem}}
`;
