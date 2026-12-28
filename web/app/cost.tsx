// Claude reads an image as 28 × 28 pixel squares, one token each, so a 1920 × 1080 screenshot is 69 × 39 = 2,691 tokens.
// https://platform.claude.com/docs/en/build-with-claude/vision
// COPIED is what "Copy for your AI tool" wrote for these two comments on /example (about 1,100 characters).
// Its token count is an estimate at 2.4 characters per token, which is on the high side.
const COPIED = `## UI feedback — https://good-dog-bakery.vercel.app/ (viewport 1920×1080)
Tokens detected: 17 tokens · 6 colors · 5 spacing · 1 radius · 5 type · 0 fonts · 0 shadows. ✓ = matches a token, ⚠ = off-token.

### 1. Make these two match — Toby [note e9157d6e]
- A: \`main > section.hero:nth-of-type(1) > div > p.actions:nth-of-type(2) > a.button.order:nth-of-type(1)\` "Order a cake" classes: \`button order\`
- B: \`main > section.hero:nth-of-type(1) > div > p.actions:nth-of-type(2) > a.button.menu:nth-of-type(2)\` "See the menu" classes: \`button menu\`
- radius: A 8px ✓ --radius-sm | B full ✓ fully rounded (pill / circle)
- padding: A 12px 18px ✓ 12px --space-2; 18px --space-3 | B 9px 18px ⚠ 9px nearest --space-1 = 8px
- height: A 47px | B 41px
- same: color #ffffff, background #7a4318, font-size 15px, font Hanken Grotesk, weight / leading 600 / 23.25px

### 2. Typo, should be “the” — Abigail [note 959ffd13]
- highlighted text: "teh"
- in context: "Baked every morning with [teh] smoothest peanut butter in to"
- selector: \`main > section.hero:nth-of-type(1) > div > p.intro:nth-of-type(1)\``;

export function Cost() {
  return (
    <section className="band cost" id="tokens">
      <div className="cost-head">
        <h2>Same feedback, about 6 times fewer tokens</h2>
        <p>AI tools pay for every token they read. Claude cuts a screenshot into small squares, and each square is one token. Crystal Clear sends only the words.</p>
      </div>
      <div className="cost-row">
        <figure>
          <figcaption><b>2,691 tokens</b>One screenshot with scribbles</figcaption>
          <div className="shot">
            <img src="/bakery.webp" width="1200" height="675" alt="A screenshot of the bakery site with red scribbles on it" />
            <svg viewBox="0 0 1200 675" aria-hidden="true">
              <path d="M300 296C220 276 60 276 22 300-10 326 20 356 150 358c130 2 176-22 164-44-8-16-60-26-130-26" />
              <path d="M252 256c-14-12-40-8-42 6-2 16 40 22 48 6 4-10-6-20-26-20" />
              <text x="336" y="336">make these match</text><text x="530" y="272">typo</text>
            </svg>
          </div>
        </figure>
        <figure>
          <figcaption><b>About 450 tokens</b>The same two comments, copied</figcaption>
          <div className="few" role="img" aria-label="450 squares, drawn at the same size as the squares on the screenshot" />
          <p className="who"><img src="/toby.webp" width="44" height="44" alt="" /><span><b>Toby</b> Make these two match</span></p>
          <p className="who"><img src="/abigail.webp" width="44" height="44" alt="" /><span><b>Abigail</b> Typo, should be “the”</span></p>
        </figure>
      </div>
      <details>
        <summary>See what your AI tool gets</summary>
        <pre>{COPIED}</pre>
      </details>
      <p className="cost-note">For a 1920 × 1080 screenshot in current Claude models. The 450 is our estimate. A small cropped screenshot costs less, and other AI tools count differently.</p>
    </section>
  );
}
