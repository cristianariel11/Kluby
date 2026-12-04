"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { formatNight } from "@/lib/format";
import { Club } from "@/lib/types";

export default function ClubPage() {
  const params = useParams<{ slug: string }>();
  const [club, setClub] = useState<Club | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ club: Club }>(`/clubs/${params.slug}`)
      .then((data) => setClub(data.club))
      .catch((reason: Error) => setError(reason.message));
  }, [params.slug]);

  if (error) return <p className="error">{error}</p>;
  if (!club) return <p className="muted">Cargando el boliche…</p>;

  return (
    <div className="stack">
      <div>
        <p className="kicker">{club.city}</p>
        <h1>{club.name}</h1>
        <p className="lede">{club.description}</p>
        <p className="muted">{club.address}</p>
      </div>
      <div className="stack">
        {(club.events ?? []).map((event) => (
          <Link className="card" key={event.id} href={`/eventos/${event.id}`}>
            <h2>{event.name}</h2>
            <p>{formatNight(event.date, event.startTime)}</p>
          </Link>
        ))}
        {(club.events ?? []).length === 0 && <p className="muted">Este boliche no tiene fechas publicadas.</p>}
      </div>
    </div>
  );
}
