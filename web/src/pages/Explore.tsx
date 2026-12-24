function CloudOnly({ title, text }: { title: string; text: string }) {
  return <div className="sheet"><div className="sheet-h"><h2>{title}</h2></div><div className="sheet-b stack small"><p className="mute" style={{ margin: 0 }}>{text}</p></div></div>;
}
export default function Explore() { return <CloudOnly title="Explorer" text="The regional facility explorer is not included in OSMOSIS OS." />; }
