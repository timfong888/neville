"use client";

import LibraryError from "@/app/components/LibraryError";
import Link from "next/link";
import PlaylistPlayer from "@/app/components/PlaylistPlayer";
import { groupByParent } from "@/lib/library/model";
import { useLibrary } from "@/lib/library/useLibrary";
import { useState } from "react";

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
          <ul className="items">
            {groups.map(({ item: m, variations }) => (
              <>
                <li key={m.id}>
                  <div className="grow">
                    <Link className="title" href={`/library/${m.id}`}>
                      {m.title}
                    </Link>
                    <span className="meta">
                      {m.lines.length} lines · {m.hasAudio ? m.voiceName : "device voice"} ·{" "}
                      {new Date(m.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  <div className="acts">
                    <Link className="btn sm" href={`/library/${m.id}`}>
                      Open
                    </Link>
                  </div>
                </li>
                {variations.map((v) => (
                  <li key={v.id} style={{ marginLeft: "1.5rem", borderLeft: "2px solid var(--line, #eee)", paddingLeft: "0.75rem" }}>
                    <div className="grow">
                      <Link className="title" href={`/library/${v.id}`}>
                        {v.title}
                      </Link>
                      <span className="meta">
                        Variation · {v.durationMinutes ? `${v.durationMinutes} min · ` : ""}{v.hasAudio ? v.voiceName : "device voice"} ·{" "}
                        {new Date(v.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                    <div className="acts">
                      <Link className="btn sm" href={`/library/${v.id}`}>
                        Open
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
