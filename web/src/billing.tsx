function CloudOnly({ title, text }: { title: string; text: string }) {
  return <div className="sheet"><div className="sheet-h"><h2>{title}</h2></div><div className="sheet-b stack small"><p className="mute" style={{ margin: 0 }}>{text}</p></div></div>;
}
export function TopNotes(_props: { meta?: any }) { return null; }
export function PlanCard(_props: any) {
  return <CloudOnly title="Edition" text="Running OSMOSIS OS (self-hosted open source, AGPLv3). No seat billing is active on this server. Cloud hosting, frontier AI, sandboxes, web search and managed phone lines are available on OSMOSIS Cloud." />;
}
