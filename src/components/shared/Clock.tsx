import { useState, useEffect } from 'react';

export function Clock() {
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const time = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const date = now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

  return (
    <div className="flex flex-col items-end leading-tight">
      <span className="font-bold text-xl tabular-nums" style={{ color: 'var(--th-text-primary)' }}>{time}</span>
      <span className="text-sm" style={{ color: 'var(--th-text-secondary)' }}>{date}</span>
    </div>
  );
}
