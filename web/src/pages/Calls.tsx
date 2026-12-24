function CloudOnly({ title, text }: { title: string; text: string }) {
  return <div className="sheet"><div className="sheet-h"><h2>{title}</h2></div><div className="sheet-b stack small"><p className="mute" style={{ margin: 0 }}>{text}</p></div></div>;
}
export const fmtPhone = (p: string) => p;
export default function Calls() { return <CloudOnly title="Phone line & calls" text="Managed phone lines, voicemails and AI receptionists are part of OSMOSIS Cloud." />; }
