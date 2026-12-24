import { BigMark, Wordmark } from './mark';
// The dark left half of the sign-in, sign-up and workspace pages. Always blue, in Paper and Night alike.
// step: where a new owner is on the way in (email, workspace, card), shown as three quiet lines.

const STEPS = ['Your work email', 'Name your workspace'];

/** last: how it ends, a card or straight in (a free account). */
export function AuthArt({ step, last = 'Add a card, 3 days free' }: { step?: number; last?: string }) {
  return (
    <section className="auth-art">
      <BigMark />
      <div className="auth-brand"><Wordmark height={26} /></div>
      <div className="auth-pitch">
        <h1>The business intelligence you build.</h1>
        <ul>
          <li><b>Say what you need.</b> AI drafts the app, the dashboard or the list.</li>
          <li><b>A person confirms it.</b> Nothing about money, people or customers goes through without a yes.</li>
          <li><b>Connect what you already use.</b> Apps read from a linked service and stay up to date.</li>
        </ul>
      </div>
      {step ? <ol className="auth-steps" aria-label="Getting started">{[...STEPS, last].map((s, i) => <li key={s} className={i + 1 < step ? 'done' : i + 1 === step ? 'now' : ''} aria-current={i + 1 === step ? 'step' : undefined}><span>{i + 1 < step ? '✓' : i + 1}</span>{s}</li>)}</ol>
        : <div className="auth-foot">Built by Service Road · stored in Canada</div>}
    </section>
  );
}
