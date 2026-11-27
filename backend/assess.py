"""Evidence-validated Urdu/English incident extraction and rule mapping."""

from __future__ import annotations

import json
import os
import re
from urllib.request import Request, urlopen

ALLOWED_TAGS = ("crash", "medical", "fire", "other")
ALLOWED_HAZARD_STATES = ("reported", "denied", "unknown")
ALLOWED_ACTIONS = ("suggest_dispatch", "clarify", "review_referral", "review_non_emergency")
ALLOWED_URGENCIES = ("prompt_review", "standard_review", "unknown")
ALLOWED_RESOURCES = ("ambulance", "fire", "rescue")

PLACE_PATTERNS = [
    "فیض آباد پل",
    "فیض آباد",
    "مری روڈ",
    "آئی جے پی روڈ",
    "آئی جے پی",
    "بلیو ایریا",
    "راولپنڈی",
    "اسلام آباد",
    "صدر",
    "Faizabad Bridge",
    "Faizabad",
    "Murree Road",
    "IJP Road",
    "Blue Area",
]

NUMBER_WORDS = {
    "ایک": 1,
    "aik": 1,
    "ek": 1,
    "one": 1,
    "دو": 2,
    "do": 2,
    "two": 2,
    "تین": 3,
    "teen": 3,
    "three": 3,
    "چار": 4,
    "chaar": 4,
    "four": 4,
    "پانچ": 5,
    "paanch": 5,
    "five": 5,
}


def _find_span(text: str, patterns: list[str]) -> str | None:
    lowered = text.lower()
    for pat in patterns:
        idx = lowered.find(pat.lower())
        if idx != -1:
            return text[idx : idx + len(pat)]
    return None


def _extract_affected(text: str) -> tuple[int | None, str | None]:
    m = re.search(
        r"(ایک|دو|تین|چار|پانچ|\d+)\s+(?:شخص|افراد|لوگ|مریض|بندے)\s+زخمی",
        text,
    )
    if m:
        token = m.group(1)
        count = int(token) if token.isdigit() else NUMBER_WORDS.get(token)
        return count, m.group(0)

    m_en = re.search(
        r"\b(one|two|three|four|five|aik|ek|do|teen|\d+)\s+(?:person|people|shakhs|zakhmi|injured)\b",
        text,
        re.IGNORECASE,
    )
    if m_en:
        token = m_en.group(1).lower()
        count = int(token) if token.isdigit() else NUMBER_WORDS.get(token)
        return count, m_en.group(0)
    return None, None


def _extract_deterministic(caller_turns: list[dict]) -> dict:
    tags: list[str] = []
    evidence: list[dict] = []
    hazards = dict.fromkeys(("injury", "fire", "trapped"), "unknown")
    place_text: str | None = None
    affected: int | None = None
    explicit_non_emergency = False
    explicit_referral = False

    crash_pats = ["ٹکرائی", "ٹکرا", "ٹکر", "حادثہ", "ایکسیڈنٹ", "takrai", "takkar", "collision", "collided", "crash", "accident"]
    medical_pats = ["بے ہوش", "دل کا دورہ", "سانس", "خون بہہ", "مریض", "behosh", "heart attack", "medical", "unconscious", "bleeding"]
    injury_neg_pats = ["کوئی زخمی نہیں", "زخمی نہیں", "koi zakhmi nahin", "zakhmi nahi", "no one is injured", "no injury", "nobody injured", "uninjured"]
    injury_pos_pats = ["ایک شخص زخمی", "زخمی", "شدید زخمی", "چوٹ", "zakhmi", "injured"]
    fire_neg_pats = ["کوئی آگ نہیں", "آگ نہیں", "aag nahin", "aag nahi", "no fire", "not on fire"]
    fire_pos_pats = ["آگ لگ گئی", "آگ لگی", "آگ", "شعلے", "aag lag", "caught fire", "on fire", "fire"]
    trap_neg_pats = ["پھنسا نہیں", "پھنسے نہیں", "کوئی نہیں پھنسا", "phansa nahin", "not trapped"]
    trap_pos_pats = ["پھنسا", "پھنسے", "پھنس گیا", "دب گیا", "phansa", "trapped", "pinned"]
    non_em_pats = ["دفتر کے اوقات", "اوقات کار", "ٹائمنگ", "office hours", "working hours", "timings"]
    referral_pats = ["بجلی بند", "پانی نہیں", "سٹریٹ لائٹ", "کوڑا", "power outage", "water supply", "street light"]

    for turn in caller_turns:
        seq = turn["seq"]
        text = turn["text"]

        if place_text is None:
            place_quote = _find_span(text, PLACE_PATTERNS)
            if place_quote:
                place_text = place_quote
                evidence.append({"field": "place_text", "seq": seq, "quote": place_quote})

        crash_q = _find_span(text, crash_pats)
        if crash_q and "crash" not in tags:
            tags.append("crash")
            evidence.append({"field": "tags.crash", "seq": seq, "quote": text})

        med_q = _find_span(text, medical_pats)
        if med_q and "medical" not in tags:
            tags.append("medical")
            evidence.append({"field": "tags.medical", "seq": seq, "quote": med_q})

        inj_neg_q = _find_span(text, injury_neg_pats)
        if inj_neg_q:
            hazards["injury"] = "denied"
            evidence.append({"field": "hazards.injury", "seq": seq, "quote": inj_neg_q})
        else:
            inj_pos_q = _find_span(text, injury_pos_pats)
            if inj_pos_q:
                hazards["injury"] = "reported"
                evidence.append({"field": "hazards.injury", "seq": seq, "quote": inj_pos_q})
                cnt, cnt_q = _extract_affected(text)
                if cnt is not None and cnt_q:
                    affected = cnt
                    evidence.append({"field": "affected", "seq": seq, "quote": cnt_q})

        fire_neg_q = _find_span(text, fire_neg_pats)
        if fire_neg_q:
            hazards["fire"] = "denied"
            evidence.append({"field": "hazards.fire", "seq": seq, "quote": fire_neg_q})
        else:
            fire_pos_q = _find_span(text, fire_pos_pats)
            if fire_pos_q:
                hazards["fire"] = "reported"
                if "fire" not in tags:
                    tags.append("fire")
                    evidence.append({"field": "tags.fire", "seq": seq, "quote": text})
                evidence.append({"field": "hazards.fire", "seq": seq, "quote": text})

        trap_neg_q = _find_span(text, trap_neg_pats)
        if trap_neg_q:
            hazards["trapped"] = "denied"
            evidence.append({"field": "hazards.trapped", "seq": seq, "quote": trap_neg_q})
        else:
            trap_pos_q = _find_span(text, trap_pos_pats)
            if trap_pos_q:
                hazards["trapped"] = "reported"
                evidence.append({"field": "hazards.trapped", "seq": seq, "quote": trap_pos_q})

        non_em_q = _find_span(text, non_em_pats)
        if non_em_q:
            explicit_non_emergency = True
            evidence.append({"field": "action", "seq": seq, "quote": non_em_q})

        ref_q = _find_span(text, referral_pats)
        if ref_q:
            explicit_referral = True
            evidence.append({"field": "action", "seq": seq, "quote": ref_q})

    return {
        "tags": tags,
        "place_text": place_text,
        "affected": affected,
        "hazards": hazards,
        "explicit_non_emergency": explicit_non_emergency,
        "explicit_referral": explicit_referral,
        "evidence": evidence,
    }


def _call_llm(caller_turns: list[dict]) -> dict | None:
    provider = os.getenv("NIDA_LLM_PROVIDER", "stub").strip().lower()
    if provider in ("", "stub", "none", "off"):
        return None

    prompt = (
        "Extract emergency dispatch facts strictly from these final caller turns. "
        "Return ONLY valid JSON with keys: tags (array of crash/medical/fire/other), "
        "place_text (string or null), affected (integer or null), "
        "hazards ({injury, fire, trapped} each reported/denied/unknown), "
        "explicit_non_emergency (bool), explicit_referral (bool), "
        "evidence (array of {field, seq, quote} where quote is an EXACT verbatim substring of that seq's text). "
        f"Turns: {json.dumps(caller_turns, ensure_ascii=False)}"
    )

    try:
        if provider == "openai_compat":
            api_key = os.getenv("NIDA_LLM_API_KEY", "").strip()
            if not api_key:
                return None
            base_url = os.getenv("NIDA_LLM_BASE_URL", "https://api.openai.com/v1").rstrip("/")
            model = os.getenv("NIDA_LLM_MODEL", "gpt-4o-mini")
            req_body = json.dumps({
                "model": model,
                "temperature": 0,
                "response_format": {"type": "json_object"},
                "messages": [{"role": "user", "content": prompt}],
            }).encode("utf-8")
            req = Request(
                f"{base_url}/chat/completions",
                data=req_body,
                headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                method="POST",
            )
            with urlopen(req, timeout=4.0) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            content = payload["choices"][0]["message"]["content"]
            return json.loads(content)

        if provider == "gemini":
            api_key = (os.getenv("GEMINI_API_KEY") or os.getenv("NIDA_LLM_API_KEY") or "").strip()
            if not api_key:
                return None
            model = os.getenv("NIDA_GEMINI_MODEL", "gemini-2.5-flash")
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
            req_body = json.dumps({
                "contents": [{"parts": [{"text": prompt}]}],
                "generationConfig": {"temperature": 0, "responseMimeType": "application/json"},
            }).encode("utf-8")
            req = Request(url, data=req_body, headers={"Content-Type": "application/json"}, method="POST")
            with urlopen(req, timeout=4.0) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            content = payload["candidates"][0]["content"]["parts"][0]["text"]
            return json.loads(content)
    except Exception:
        return None
    return None


def _validate_and_map(raw: dict, caller_turns: list[dict], revision: int) -> dict:
    turn_map = {t["seq"]: t["text"] for t in caller_turns}
    through_seq = caller_turns[-1]["seq"]

    valid_evidence: list[dict] = []
    seen_ev: set[tuple[str, int, str]] = set()
    for item in raw.get("evidence") or []:
        if not isinstance(item, dict):
            continue
        field = item.get("field")
        seq = item.get("seq")
        quote = item.get("quote")
        if (
            isinstance(field, str)
            and isinstance(seq, int)
            and seq in turn_map
            and isinstance(quote, str)
            and quote.strip()
            and quote in turn_map[seq]
        ):
            key = (field, seq, quote)
            if key not in seen_ev:
                seen_ev.add(key)
                valid_evidence.append({"field": field, "seq": seq, "quote": quote})

    ev_fields = {e["field"] for e in valid_evidence}

    tags = [t for t in (raw.get("tags") or []) if t in ALLOWED_TAGS and f"tags.{t}" in ev_fields]
    raw_hazards = raw.get("hazards") or {}
    hazards = {}
    for hk in ("injury", "fire", "trapped"):
        val = raw_hazards.get(hk, "unknown")
        if val in ("reported", "denied") and f"hazards.{hk}" in ev_fields:
            hazards[hk] = val
        else:
            hazards[hk] = "unknown"

    # Reconcile denied fire removing accidental fire tag
    if hazards["fire"] == "denied" and "fire" in tags:
        tags.remove("fire")

    place_text = raw.get("place_text")
    if not (isinstance(place_text, str) and place_text.strip() and "place_text" in ev_fields):
        place_text = None

    affected = raw.get("affected")
    if not (isinstance(affected, int) and affected >= 0 and "affected" in ev_fields):
        affected = None

    resources: list[str] = []
    rules: list[str] = []

    def add_rule(resource: str | None, rule_name: str) -> None:
        if resource and resource in ALLOWED_RESOURCES and resource not in resources:
            resources.append(resource)
        if rule_name not in rules:
            rules.append(rule_name)

    if "crash" in tags:
        if hazards["injury"] == "reported":
            add_rule("ambulance", "crash_with_injury")
        else:
            add_rule("ambulance", "reported_collision")

    if "medical" in tags or (hazards["injury"] == "reported" and "crash" not in tags):
        add_rule("ambulance", "medical_emergency")

    if hazards["fire"] == "reported":
        if "fire" not in tags and "hazards.fire" in ev_fields:
            tags.append("fire")
        add_rule("fire", "active_fire")

    if hazards["trapped"] == "reported":
        add_rule("rescue", "reported_entrapment")

    if resources:
        action = "suggest_dispatch"
        urgency = "prompt_review"
    elif raw.get("explicit_referral") and "action" in ev_fields:
        action = "review_referral"
        urgency = "standard_review"
        add_rule(None, "explicit_referral")
    elif raw.get("explicit_non_emergency") and "action" in ev_fields:
        action = "review_non_emergency"
        urgency = "standard_review"
        add_rule(None, "explicit_non_emergency")
    else:
        action = "clarify"
        urgency = "unknown"
        add_rule(None, "insufficient_detail")

    return {
        "revision": revision,
        "through_seq": through_seq,
        "tags": tags,
        "place_text": place_text,
        "affected": affected,
        "hazards": hazards,
        "action": action,
        "urgency": urgency,
        "resources": resources,
        "rules": rules,
        "evidence": valid_evidence,
    }


def assess_turns(turns: list[dict], next_revision: int) -> dict | None:
    """Assess final caller turns using configured LLM or deterministic span rules."""
    if os.getenv("NIDA_ANALYSIS_DISABLED") == "1":
        return None
    caller_turns = [t for t in turns if t.get("role") == "caller" and isinstance(t.get("text"), str) and t["text"].strip()]
    if not caller_turns:
        return None
    raw = _call_llm(caller_turns)
    if raw is None:
        raw = _extract_deterministic(caller_turns)
    return _validate_and_map(raw, caller_turns, next_revision)
