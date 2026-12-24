function CloudOnly({ title, text }: { title: string; text: string }) {
  return <div className="sheet"><div className="sheet-h"><h2>{title}</h2></div><div className="sheet-b stack small"><p className="mute" style={{ margin: 0 }}>{text}</p></div></div>;
}
export default function Operators(_props: any) { return <CloudOnly title="Operators" text="Regional operator intelligence is not included in OSMOSIS OS." />; }
export function OperatorDetail(_props: { name?: string }) { return <Operators />; }
