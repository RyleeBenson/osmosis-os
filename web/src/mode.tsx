// What the server allows of the market side (docs/history/TIERS-PLAN.md). There is no Market/Team switch any more
// (Rylee, 2026-12-05): market screens show by role, unless an owner turned them off for the company.
import { useEffect, useState } from 'react';
import { api } from './api';
import { Link } from './ui';

export interface Access { mode: string; locked: boolean; plan: string }
let cached: Promise<Access> | null = null;
export function useAccess() {
  const [acc, setAcc] = useState<Access | null>(null);
  useEffect(() => {
    cached ??= api<Access>('/api/explore/me').catch(() => ({ mode: 'market', locked: false, plan: 'team' }));
    cached.then(setAcc);
  }, []);
  return acc;
}
export const MARKET_PATHS = /^\/(sales$|map$|operators|facilities|dispatch|reports$|r\/)/;
export const TEAM_ROLES = ['owner', 'dispatcher', 'office', 'sales'];

export function TeamModeNotice({ locked }: { locked: boolean }) {
  return <div className="sheet"><div className="empty"><h2 style={{ marginBottom: 6 }}>This screen isn’t part of your workspace</h2><p>{locked ? 'It shows oil and gas activity, for companies that picked oilfield as their kind of work in Settings.' : 'It is for the office and sales.'}</p><Link to="/dash" className="btn">Open the dashboard</Link></div></div>;
}
