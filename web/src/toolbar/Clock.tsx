import { useEffect, useState } from "react";
import { clock } from "../format";

export function Clock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  return <span className="clock">{clock(now)}</span>;
}
