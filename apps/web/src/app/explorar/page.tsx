"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { formatNight } from "@/lib/format";
import { Club } from "@/lib/types";

export default function ExplorePage() {
  const [clubs, setClubs] = useState<Club[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ clubs: Club[] }>("/clubs")
      .then((data) => setClubs(data.clubs))
      .catch((reason: Error) => setError(reason.message));
  }, []);

  return (
    <div className="stack">
      <div>
        <p className="kicker">Explorar</p>
        <h1>Fechas abiertas</h1>
        <p className="lede">Boliches con al menos una noche publicada.</p>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="grid-2">
        {clubs.map((club) => (
          <Link className="card" key={club.id} href={`/boliches/${club.slug}`}>
            <p className="kicker">{club.city}</p>
            <h2>{club.name}</h2>
            <p>{club.description}</p>
            <p>
              {club.events?.[0]
                ? formatNight(club.events[0].date, club.events[0].startTime)
                : "Sin fechas"}
            </p>
          </Link>
        ))}
      </div>
      {!error && clubs.length === 0 && <p className="muted">Todavía no hay fechas publicadas.</p>}
    </div>
  );
}
