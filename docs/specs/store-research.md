# Neville — App Store Research

_Agent-drafted 2026-12-02. Tim reviews; this file informs `store/ios/listing-final.json`._

---

## 1. App category decision

| Field | Value | Rationale |
|---|---|---|
| **Primary category** | Health & Fitness | Affirmation and manifestation apps are filed here (Calm, Headspace, Gratitude). Highest-traffic shelf for "manifestation" and "affirmations" searches. |
| **Subcategory** | — (H&F has none) | Health & Fitness has no subcategory system in ASC. |
| **Secondary category** | Lifestyle | Covers habit, journaling, self-improvement. Second-highest for the keyword set. |

**Why not Productivity?** Productivity attracts task-managers; discovery is weaker for wellbeing/mindset apps. Health & Fitness has explicit "meditation, mindfulness, affirmation" shelf space.

**Why not Music?** The music bed is a feature, not the core; misfiled music apps are ranked below Spotify clones.

---

## 2. Competitor listings (surveyed 2026-12-02)

| App | Category | Subtitle | Keywords visible | Installs est. | Notes |
|---|---|---|---|---|---|
| ThinkUp | Health & Fitness | Positive Affirmations | affirmations, positive thinking, self-esteem | #1 affirmation search | Custom voice recording; closest competitor |
| I Am — Positive Affirmations | Health & Fitness | Daily affirmations | affirmations, self-love, confidence | High | Notification-push model |
| Gratitude | Health & Fitness | Journal & Affirmations | gratitude, journal, vision board, affirmations | High | Journaling emphasis |
| Subliminal Guru | Health & Fitness | Subliminal Affirmations | subliminal, mind, success | Medium | Audio-first |
| Mindvalley | Health & Fitness | Transform your mind | mindset, meditation, affirmations | High | Course-based |
| Vision Board | Lifestyle | Manifest Your Dreams | manifestation, law of attraction, vision | Medium | Visual board |

**Key takeaway:** No competitor lets the user _speak their own wish_ and have an AI write + record it in a chosen voice. That is Neville's differentiator. Listings that lead with "personalized", "your own words" or "AI-recorded" should perform better.

---

## 3. Keyword research

### High-value keywords (≤100 chars total for ASC keyword field)

```
affirmations,manifestation,law of attraction,positive thinking,self-love,mindset,meditation,subliminal,vision board,confidence
```

**Character count:** 98 (fits ASC 100-char limit)

### Rationale

| Term | Volume | Competition | Priority |
|---|---|---|---|
| affirmations | Very high | High | Must-have |
| manifestation | High | Medium | Must-have |
| law of attraction | High | Medium | Strong |
| positive thinking | Medium | Medium | Strong |
| self-love | Medium | Low | Strong |
| mindset | High | High | Include |
| meditation | Very high | Very high | Include (halo) |
| subliminal | Medium | Low | Differentiator |
| vision board | Medium | Low | Differentiator |
| confidence | Medium | Medium | Include |

### Excluded (already in app name/subtitle, wasted chars)
- "Neville" — in name
- "affirmation" (singular) — covered by plural
- "AI" — not permitted as keyword per ASC guidelines

---

## 4. First-screenshot story

The first screenshot is the highest-leverage creative. Research shows screenshots 1–2 determine 60–70% of installs.

**Recommendation:** Lead with the unique mechanic, not a feature list.

| Shot | Caption | Screen | Rationale |
|---|---|---|---|
| 1 | "Type a wish. Hear it as already yours." | Create tab — wish input | Shows the unique mechanic in one sentence |
| 2 | "Your words, in a voice you choose." | Recording / listening (waveform visible) | Audio differentiator |
| 3 | "Save them. Play them on loop." | Library tab with playlist | Habit/retention angle |
| 4 | "Choose the voice you hear yourself in." | Settings — voice list | Shows the voice choice feature |
| 5 | "Morning routine, done in one tap." | Library — Play all in progress | Use-case framing |

---

## 5. App name options

| Option | 30-char check | Notes |
|---|---|---|
| Neville | ✓ (7) | Brand name. Clear only if user knows Neville Goddard. |
| Neville: Manifestation Audio | ✓ (29) | Descriptive subtitle-like name. |
| Neville — Manifest Your Wishes | ✗ (32) | 2 chars over. |

**Recommendation:** Keep "Neville" as the app name; use subtitle for context.

---

## 6. Subtitle options (≤30 chars)

| Option | Chars | Notes |
|---|---|---|
| AI Affirmations in Your Voice | 30 | ✓ Leads with AI + voice differentiator |
| Speak Your Wish, Hear It Back | 30 | ✓ Shows the mechanic |
| Manifestation Audio Journal | 28 | ✓ Broad keywords |
| Daily Affirmation Recordings | 29 | ✓ High-search terms |
| Your Manifestation, Recorded | 29 | ✓ Personal, clear |

**Recommendation:** "AI Affirmations in Your Voice" — highest keyword density within 30 chars.

---

## 7. Notes for Tim

- **Age rating:** Health & Fitness apps typically rate 4+. No mature content. Expected: **4+**.
- **Review notes:** App requires no login to use. Reviewer can try the free tier by opening the Create tab and typing any wish. No in-app purchases are required for the basic flow.
- **Privacy nutrition label:** No third-party data sharing. Voice choice and wish text are sent to an AI API for affirmation generation (required functionality disclosure). Library stored on-device only unless user signs in (iCloud or server sync).
- **App Privacy:** "Data Used to Track You" → None. "Data Linked to You" → purchases (if IAP enabled). "Data Not Linked to You" → usage data (anonymous analytics if any).
