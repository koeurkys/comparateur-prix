import { CreditLine, Photo, useCredits } from "../photos";
import { ErrorText, Loading } from "../ui";

export function PhotoCreditsPage() {
  const credits = useCredits();
  return (
    <div className="narrow"><h1>Photos</h1>
      <p className="muted">Ces photos libres viennent de Wikimedia Commons. Elles ont été recadrées. Merci à leurs auteurs.</p>
      <ErrorText error={credits.error} />
      {!credits.data ? <Loading /> : <ul className="credits">{Object.entries(credits.data).map(([name, credit]) => <li key={name}><Photo name={name} /><span className="muted"><CreditLine credit={credit} /></span></li>)}</ul>}
    </div>
  );
}
