import { useState } from 'react';
import { useSession } from '../ui';
import { AuthArt } from '../authart';
import { SignInSteps } from '../signinsteps';
import { PRODUCT } from '../../../worker/src/brand';

export default function SignIn() {
  const { setUser } = useSession();
  const [step, setStep] = useState('');
  return (
    <div className="auth">
      <AuthArt step={step === 'code' ? 1 : undefined} />
      <section className="auth-form">
        <div className="box">
          <SignInSteps
            title={`Sign in to ${PRODUCT}`}
            lead="New here? The same email makes your account."
            note="You can get a 6-digit sign-in code each time, or set a password."
            foot={<a className="btn ghost block" href="/try">Look around the sample company first</a>}
            onStep={setStep}
            onIn={setUser}
          />
        </div>
      </section>
    </div>
  );
}
