import { useEffect, useState } from 'react';

// Cosmetic lighting follows the device clock. Seasons match the northern hemisphere.
export function houseScene(date: Date) {
  const hour = date.getHours();
  const month = date.getMonth();
  const season = ['winter', 'spring', 'summer', 'autumn'] as const;
  const period =
    hour < 6 || hour >= 20 ? 'night' : hour < 11 ? 'morning' : hour < 17 ? 'day' : 'sunset';
  return { period, season: season[Math.floor(((month + 1) % 12) / 3)] };
}

export function useHouseScene() {
  const [scene, setScene] = useState(() => houseScene(new Date()));

  useEffect(() => {
    let timer: number | undefined;
    function refresh() {
      window.clearTimeout(timer);
      if (document.hidden) return;
      const now = new Date();
      const next = houseScene(now);
      setScene((prev) =>
        prev.period === next.period && prev.season === next.season ? prev : next,
      );
      const nextHour = new Date(now);
      nextHour.setMinutes(60, 0, 0);
      timer = window.setTimeout(refresh, nextHour.getTime() - now.getTime());
    }
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return scene;
}
