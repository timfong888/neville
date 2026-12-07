"use client";

import LibraryError from "@/app/components/LibraryError";
import Link from "next/link";
import PlaylistPlayer from "@/app/components/PlaylistPlayer";
import { groupByParent } from "@/lib/library/model";
import { useLibrary } from "@/lib/library/useLibrary";
import { useState } from "react";

const COVER_GRADIENTS = [
  "linear-gradient(135deg, #2D1B69 0%, #3D7EFF 100%)",
  "linear-gradient(135deg, #0A2342 0%, #1A5FE0 100%)",
  "linear-gradient(135deg, #1a237e 0%, #3D7EFF 100%)",
  "linear-gradient(135deg, #0D1B2A 0%, #0943FA 100%)",
  "linear-gradient(135deg, #1B003B 0%, #6C46FF 100%)",
  "linear-gradient(135deg, #0A1628 0%, #3D7EFF 100%)",
];

function coverGradient(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return COVER_GRADIENTS[h % COVER_GRADIENTS.length];
}

function coverInitial(title: string): string {
  return (title || "M").charAt(0).toUpperCase();
}

export default function LibraryPage() {
  const { lib, ready, store, error, reload } = useLibrary();
  const [playAll, setPlayAll] = useState(false);
  const groups = groupByParent(lib.manifestations);
  const items = groups.map((g) => g.item);

  return (
    <>
      <h1>My manifestations</h1>
      <p className="lede">
        Everything you have saved, newest first. Play them all, or put them into a{" "}
        <Link href="/playlists">playlist</Link>.
      </p>
      {store.kind === "device" && (
        <p className="small muted">Saved on this device only. <Link href="/account">An account</Link> keeps them on every device.</p>
      )}

      {!ready ? null : error ? (
        <LibraryError error={error} retry={reload} />
      ) : items.length === 0 ? (
        <div className="card">
          <p>Nothing saved yet.</p>
          <p className="muted">
            Make a manifestation, then tap <b>Save</b> on the player.
          </p>
          <Link className="btn primary" href="/">
            Create one
          </Link>
        </div>
      ) : (
        <>
          {playAll ? (
            <div className="card">
              <PlaylistPlayer items={items} title="Library" />
              <p className="banner">
                <button className="chip" onClick={() => setPlayAll(false)}>
                  Close player
                </button>
              </p>
            </div>
          ) : (
            <button className="btn primary block" onClick={() => setPlayAll(true)}>
              ▶ Play all {items.length}
            </button>
          )}
          <ul className="lib-items">
            {groups.map(({ item: m, variations }) => (
              <>
                <li key={m.id}>
                  <div className="item-cover" style={{ background: coverGradient(m.id) }}>
                    <span style={{ color: "#fff", fontFamily: "var(--serif)", fontWeight: 700, opacity: 0.9 }}>
                      {coverInitial(m.title)}
                    </span>
                  </div>
                  <div className="grow">
                    <Link className="title" href={`/library/${m.id}`}>
                      {m.title}
                    </Link>
                    <span className="meta">
                      {m.hasAudio ? m.voiceName : "device voice"} · {m.lines.length} lines ·{" "}
                      {new Date(m.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  <div className="acts">
                    <Link className="btn sm" href={`/library/${m.id}`}>
                      ▶
                    </Link>
                  </div>
                </li>
                {variations.map((v) => (
                  <li key={v.id}>
                    <div className="item-cover" style={{ background: coverGradient(v.id) }}>
                      <span style={{ color: "#fff", fontFamily: "var(--serif)", fontWeight: 700, opacity: 0.9 }}>
                        {coverInitial(v.title)}
                      </span>
                    </div>
                    <div className="grow">
                      <Link className="title" href={`/library/${v.id}`} style={{ fontSize: "14px" }}>
                        {v.title}
                      </Link>
                      <span className="meta">
                        Variation · {v.durationMinutes ? `${v.durationMinutes} min · ` : ""}{v.hasAudio ? v.voiceName : "device voice"} ·{" "}
                        {new Date(v.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                    <div className="acts">
                      <Link className="btn sm" href={`/library/${v.id}`}>
                        ▶
                      </Link>
                    </div>
                  </li>
                ))}
              </>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
