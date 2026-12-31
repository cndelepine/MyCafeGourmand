"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Locale } from "@/content/schema";

const copy = {
  en: ["Latest recipes", "Previous recipe", "Next recipe", "Pause", "Play"],
  fr: ["Dernières recettes", "Recette précédente", "Recette suivante", "Pause", "Lecture"],
  ru: ["Новые рецепты", "Предыдущий рецепт", "Следующий рецепт", "Пауза", "Запустить"]
};

export function LatestRecipes({ locale, children }: { locale: Locale; children: ReactNode }) {
  const [title, previous, next, pause, play] = copy[locale];
  const track = useRef<HTMLDivElement>(null);
  const [running, setRunning] = useState(false);
  const [hover, setHover] = useState(false);

  function advance(direction: number) {
    const row = track.current;
    if (!row || row.children.length < 2) return;
    const step = row.children[1].getBoundingClientRect().left
      - row.children[0].getBoundingClientRect().left;
    const end = row.scrollWidth - row.clientWidth;
    const target = direction > 0 && row.scrollLeft >= end - 2 ? 0
      : direction < 0 && row.scrollLeft < 2 ? end
      : row.scrollLeft + step * direction;
    row.scrollTo({ left: target });
  }

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    function update() { setRunning(!motion.matches); }
    update();
    motion.addEventListener("change", update);
    return () => motion.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!running || hover) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) advance(1);
    }, 6500);
    return () => window.clearInterval(timer);
  }, [running, hover]);

  function move(direction: number) {
    setRunning(false);
    advance(direction);
  }

  return (
    <section aria-labelledby="latest-title" onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}>
      <div className="latest-heading">
        <h2 id="latest-title">{title}</h2>
        <button type="button" aria-label={previous} onClick={() => move(-1)}>←</button>
        <button type="button" aria-label={running ? pause : play}
          onClick={() => setRunning(!running)}>{running ? "Ⅱ" : "▶︎"}</button>
        <button type="button" aria-label={next} onClick={() => move(1)}>→</button>
      </div>
      <div className="latest-track" ref={track} onFocus={() => setRunning(false)}
        onPointerDown={() => setRunning(false)}>{children}</div>
    </section>
  );
}
