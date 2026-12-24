function CloudOnly({ title, text }: { title: string; text: string }) {
  return <div className="sheet"><div className="sheet-h"><h2>{title}</h2></div><div className="sheet-b stack small"><p className="mute" style={{ margin: 0 }}>{text}</p></div></div>;
}
export default function Builder(_props: any) { return <CloudOnly title="Custom tool & film builder" text="Sandboxed tool and film building runs on OSMOSIS Cloud. Custom lists, calculators and views are included right here in OSMOSIS OS." />; }
export function ToolPage(_props: { id?: string }) { return <Builder />; }
export function ToolsNav(_props: { active?: (to: string) => boolean; owner?: boolean; icon?: any; short?: boolean }) { return null; }
export function HomeTools(_props: any) { return null; }
export function PlanCard(_props: { x?: any; go?: (to: string) => void }) { return null; }
