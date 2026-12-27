import { Cost } from './cost';
import { Demo } from './demo';
import { Links } from './links';
import { Logo } from './logo';
import { Progress } from './progress';
import { StartForm } from './start-form';
import './home.css';

export default function Home() {
  return (
    <div className="home">
      <Progress />
      <header className="band hero" id="top">
        <p className="wordmark"><Logo size={68} face={false} /></p>
        <div className="hero-grid">
          <div>
            <h1>A <span className="doodle">doodle<svg viewBox="0 0 300 110" preserveAspectRatio="none" aria-hidden="true"><path d="M262 22C196 2 70 4 26 34-14 62 30 98 128 102c92 4 164-16 164-50C292 20 190 6 96 14" /></svg></span> doc for designers</h1>
            <p className="lede">Save tokens, no more screenshots needed!</p>
            <StartForm id="link" />
          </div>
          <div className="pack" role="img" aria-label="Three painted dogs, Toby, Abigail and Crystal, each leaving a comment">
            <img className="abigail" src="/abigail-large.webp" width="520" height="375" alt="" />
            <img className="toby" src="/toby-large.webp" width="520" height="348" alt="" />
            <img className="crystal" src="/crystal-large.webp" width="720" height="680" alt="" />
            <span className="say one">bigger?</span>
            <span className="say two">typo!</span>
            <span className="say three">love it</span>
          </div>
        </div>
      </header>

      <section className="band show" id="how">
        <h2>See how commenting works</h2>
        <Demo />
      </section>

      <Cost />

      <Links />

      <footer className="band close">
        <div>
          <h2>Finally... designers being designers!</h2>
          <StartForm id="link-again" />
        </div>
        <div className="peek" aria-hidden="true">
          <img src="/abigail-large.webp" width="520" height="375" alt="" />
          <img src="/crystal-large.webp" width="720" height="680" alt="" />
          <img src="/toby-large.webp" width="520" height="348" alt="" />
        </div>
      </footer>
    </div>
  );
}
