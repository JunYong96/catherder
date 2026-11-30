const WIDTHS = [70, 55, 85, 60, 75];

/** 세션 스캔 중 로딩 표시 (F7-2) */
export function Skeleton({ rows }: { rows: number }) {
  return <>{Array.from({ length: rows }, (_, i) => <div key={i} className="skel" style={{ width: `${WIDTHS[i % 5]}%` }} />)}</>;
}
