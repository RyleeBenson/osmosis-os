function CloudOnly({ title, text }: { title: string; text: string }) {
  return <div className="sheet"><div className="sheet-h"><h2>{title}</h2></div><div className="sheet-b stack small"><p className="mute" style={{ margin: 0 }}>{text}</p></div></div>;
}
export function PayPage(_props: { token?: string }) { return <CloudOnly title="Online payments" text="Managed Stripe Connect payments are part of OSMOSIS Cloud." />; }
export function PaymentsCard(_props: any) { return <CloudOnly title="Online payments" text="Managed Stripe Connect payments are part of OSMOSIS Cloud." />; }
export function InvoicePayments(_props: any) { return null; }
export function PrintPayLine(_props: any) { return null; }
export function useInvoicePay(_id?: string, _bump?: string) { return { pay: null as any, reload: () => {} }; }
