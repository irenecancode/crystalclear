const HOSTS = ['Vercel', 'Netlify', 'Lovable', 'Bolt', 'Replit', 'GitHub Pages', 'Cloudflare Pages', 'Firebase'];

/** One hand-drawn arrow, flipped to go up or down. */
const Arrow = ({ to }: { to: string }) => (
  <svg className={`arrow ${to}`} viewBox="0 0 90 90" aria-hidden="true"><path d="M6 84C10 48 34 30 80 27M64 12c5 7 10 11 17 15-7 3-13 8-18 16" /></svg>
);

/** What happens to a pasted link: two ways in, one link out. */
export function Links() {
  return (
    <section className="band links" id="links">
      <h2>Which links work</h2>
      <div className="flow">
        <div className="box from"><b>Your prototype link</b></div>
        <Arrow to="up" />
        <div className="box easy">
          <h3>Public prototype</h3>
          <ul>{HOSTS.map(h => <li key={h}>{h}</li>)}</ul>
          <p><b>Opens straight away</b></p>
        </div>
        <Arrow to="down" />
        <div className="box code">
          <h3>Your own domain, or behind a login</h3>
          <p><b>Add one line of code.</b> You get the line, and a prompt so your AI tool can add it for you.</p>
        </div>
        <Arrow to="in-down" />
        <Arrow to="in-up" />
        <div className="box out">
          <div className="faces">{['toby', 'crystal', 'abigail'].map(d => <img key={d} src={`/${d}.webp`} width="52" height="52" alt="" />)}</div>
          <h3>One link for your team</h3>
          <p>Anyone who has it can read and add comments, so only share it with people you trust. There are no accounts yet.</p>
        </div>
      </div>
    </section>
  );
}
