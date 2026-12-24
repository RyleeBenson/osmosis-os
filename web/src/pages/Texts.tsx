function CloudOnly({ title, text }: { title: string; text: string }) {
  return <div className="sheet"><div className="sheet-h"><h2>{title}</h2></div><div className="sheet-b stack small"><p className="mute" style={{ margin: 0 }}>{text}</p></div></div>;
}
export default function Texts() { return <CloudOnly title="Texts" text="Managed SMS messaging is part of OSMOSIS Cloud." />; }
