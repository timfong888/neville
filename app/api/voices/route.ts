import { supportsFixedVoice } from "@/lib/adult/voiceContract";
import { NextResponse } from "next/server";
import { DEFAULT_VOICE_ID, ENABLED_VOICES, describeVoice } from "@/lib/voices";
import { currentUser } from "@/lib/server/accounts";
import { isAdultTierUser } from "@/lib/adult/tier";
import { explicitVoiceRoute } from "@/lib/adult/explicitVoice";
import { LIMITS } from "@/lib/server/limits";

// The list of voices the app offers, keyed by their id.
// A Vercel deploy is enough to add, remove or change the default.
export async function GET(req: Request) {
  const user = await currentUser(req);
  const adult = isAdultTierUser(user?.email ?? null);
  const route = explicitVoiceRoute({ allowlistedAdult: adult && supportsFixedVoice(req), providerId: adult ? LIMITS.adultExplicitTtsProvider : null, candidates: LIMITS.adultTtsCandidates });
  return NextResponse.json({ voices: ENABLED_VOICES, default: DEFAULT_VOICE_ID,
    ...(route.voice ? { voiceRoute: "adult", fixedVoice: { id: route.voice.id, name: describeVoice(route.voice.id).name } } : {}),
  });
}
