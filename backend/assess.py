"""Evidence-validated Urdu/English incident extraction and rule mapping."""

from __future__ import annotations

import json
import os
import re
import threading
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from backend.groq_io import open_inference
from backend.config import GROQ_BASE, GROQ_FALLBACK_LLM_MODEL, PROVIDER_USER_AGENT, resolve_llm_mode
from location_support import resolve_location

ALLOWED_TAGS = ("crash", "medical", "fire", "other")
ALLOWED_HAZARD_STATES = ("reported", "denied", "unknown")
ALLOWED_ACTIONS = ("suggest_dispatch", "clarify", "review_referral", "review_non_emergency")
ALLOWED_URGENCIES = ("prompt_review", "standard_review", "unknown")
ALLOWED_RESOURCES = ("ambulance", "fire", "rescue")

PLACE_PATTERNS = [
    "فیض آباد پل",
    "فیض آباد",
    "فیز آباد پل",
    "فیز آباد",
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
    "یک": 1,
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
    "چھ": 6,
    "chhay": 6,
    "six": 6,
    "سات": 7,
    "saat": 7,
    "seven": 7,
    "آٹھ": 8,
    "aath": 8,
    "eight": 8,
    "نو": 9,
    "nau": 9,
    "nine": 9,
    "دس": 10,
    "das": 10,
    "ten": 10,
}

_LLM_LOCK = threading.Lock()
_LOCAL_MODEL_CACHE: dict[str, tuple[object, object]] = {}

FEW_SHOT_SYSTEM_PROMPT = """Extract emergency dispatch JSON from Urdu/English caller turns.
Valid tags: "crash" (گاڑی/موٹر سائیکل ٹکرائی/حادثہ), "medical" (بے ہوش/مریض/دل), "fire" (آگ لگ گئی), "other".
hazards keys ("injury","fire","trapped"): "reported" if present, "denied" if explicitly negated (نہیں/نہ), else "unknown".
evidence: array of {"field": "tags.crash"|"tags.medical"|"tags.fire"|"hazards.injury"|"hazards.fire"|"hazards.trapped"|"place_text"|"affected"|"action", "seq": int, "quote": EXACT substring copied from turn text}.

Example 1 input: [{"seq":1,"text":"مری روڈ پر گاڑی ٹکرائی ہے، ایک شخص زخمی ہے۔"}]
Example 1 output: {"tags":["crash"],"place_text":"مری روڈ","affected":1,"hazards":{"injury":"reported","fire":"unknown","trapped":"unknown"},"explicit_non_emergency":false,"explicit_referral":false,"evidence":[{"field":"place_text","seq":1,"quote":"مری روڈ"},{"field":"tags.crash","seq":1,"quote":"گاڑی ٹکرائی ہے"},{"field":"hazards.injury","seq":1,"quote":"ایک شخص زخمی ہے"},{"field":"affected","seq":1,"quote":"ایک شخص زخمی"}]}

Example 2 input: [{"seq":1,"text":"اب گاڑی میں آگ لگ گئی ہے، ڈرائیور پھنسا ہوا ہے۔"}]
Example 2 output: {"tags":["fire"],"place_text":null,"affected":null,"hazards":{"injury":"unknown","fire":"reported","trapped":"reported"},"explicit_non_emergency":false,"explicit_referral":false,"evidence":[{"field":"tags.fire","seq":1,"quote":"آگ لگ گئی ہے"},{"field":"hazards.fire","seq":1,"quote":"آگ لگ گئی ہے"},{"field":"hazards.trapped","seq":1,"quote":"پھنسا ہوا ہے"}]}

Example 3 input: [{"seq":1,"text":"گاڑی ٹکرائی ہے مگر آگ نہیں لگی۔"}]
Example 3 output: {"tags":["crash"],"place_text":null,"affected":null,"hazards":{"injury":"unknown","fire":"denied","trapped":"unknown"},"explicit_non_emergency":false,"explicit_referral":false,"evidence":[{"field":"tags.crash","seq":1,"quote":"گاڑی ٹکرائی ہے"},{"field":"hazards.fire","seq":1,"quote":"آگ نہیں لگی"}]}

Example 4 input: [{"seq":1,"text":"دفتر کے اوقات کیا ہیں؟"}]
Example 4 output: {"tags":[],"place_text":null,"affected":null,"hazards":{"injury":"unknown","fire":"unknown","trapped":"unknown"},"explicit_non_emergency":true,"explicit_referral":false,"evidence":[{"field":"action","seq":1,"quote":"دفتر کے اوقات"}]}

Return ONLY JSON."""


def _find_span(text: str, patterns: list[str]) -> str | None:
    lowered = text.lower()
    for pat in patterns:
        idx = lowered.find(pat.lower())
        if idx != -1:
            return text[idx : idx + len(pat)]
    return None


def _extract_affected(text: str) -> tuple[int | None, str | None]:
    m = re.search(
        r"(ایک|یک|دو|تین|چار|پانچ|چھ|سات|آٹھ|نو|دس|\d+)\s+(?:شخص|افراد|لوگ|مریض|بندے)\s+(?:زخمی|سکمی|بے ہوش)",
        text,
    )
    if m:
        token = m.group(1)
        count = int(token) if token.isdigit() else NUMBER_WORDS.get(token)
        return count, m.group(0)

    m_en = re.search(
        r"\b(one|two|three|four|five|six|seven|eight|nine|ten|aik|ek|do|teen|chaar|paanch|\d+)\s+(?:person|people|shakhs|zakhmi|injured)\b",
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

    crash_pats = ["ٹکرائی", "ٹکرا", "ٹکر", "تکرائی", "الٹ گئی", "حادثہ", "ایکسیڈنٹ", "موٹر سائیکل", "موٹرسائیکل", "ایمبولینس", "takrai", "takkar", "collision", "collided", "crash", "accident"]
    medical_pats = ["بے ہوش", "دل کا دورہ", "سانس", "دم گھٹ", "خون بہہ", "مریض", "ایمبولینس", "behosh", "heart attack", "medical", "unconscious", "bleeding"]
    injury_neg_pats = ["کوئی زخمی نہیں", "زخمی نہیں", "koi zakhmi nahin", "zakhmi nahi", "no one is injured", "no injury", "nobody injured", "uninjured", "چوٹ نہیں آئی", "کسی کو کوئی چوٹ نہیں"]
    injury_pos_pats = ["ایک شخص زخمی", "شدید زخمی", "زخمی", "زخم", "سکمی", "شدید چوٹ", "چوٹ", "zakhmi", "injured"]
    fire_neg_pats = ["کوئی آگ نہیں", "آگ نہیں", "aag nahin", "aag nahi", "no fire", "not on fire"]
    fire_pos_pats = ["آگ لگ گئی", "آگ لگی", "آگ لگ رہی", "آگ لگ چکی", "فائر بریگیڈ", "سلنڈر پھٹ", "دھواں", "شعلے", "aag lag", "caught fire", "on fire", "fire"]
    trap_neg_pats = ["پھنسا نہیں", "پھنسے نہیں", "کوئی نہیں پھنسا", "phansa nahin", "not trapped"]
    trap_pos_pats = ["پھنسا", "پھنسے", "پھنس گیا", "دب گیا", "ریسکیو", "phansa", "trapped", "pinned"]
    non_em_pats = ["دفتر کے اوقات", "دفتر کے اوکات", "اوقات کار", "ٹائمنگ", "office hours", "working hours", "timings"]
    referral_pats = ["بجلی بند", "پانی نہیں", "سٹریٹ لائٹ", "کوڑا", "power outage", "water supply", "street light"]

    fire_uncertain_pats = ["آگ لگی ہے یا نہیں", "آگ لگی یا نہیں", "آگ کا پتا نہیں", "whether there is a fire", "not sure if there is a fire"]
    for turn in caller_turns:
        seq = turn["seq"]
        text = turn["text"]

        if place_text is None:
            place_quote = _find_span(text, PLACE_PATTERNS)
            if not place_quote:
                best_loc, _ = resolve_location(text)
                if best_loc is not None:
                    place_quote = text[best_loc["start"] : best_loc["end"]]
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

        fire_uncertain = _find_span(text, fire_uncertain_pats)
        fire_neg_q = _find_span(text, fire_neg_pats) if not fire_uncertain else None
        if fire_neg_q:
            hazards["fire"] = "denied"
            evidence.append({"field": "hazards.fire", "seq": seq, "quote": fire_neg_q})
        else:
            fire_pos_q = _find_span(text, fire_pos_pats) if not fire_uncertain else None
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


def _strip_json_fences(raw_text: str) -> str:
    cleaned = re.sub(r"<think>[\s\S]*?</think>", "", raw_text, flags=re.IGNORECASE).strip()
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
    cleaned = re.sub(r"\s*```$", "", cleaned).strip()
    first = cleaned.find("{")
    last = cleaned.rfind("}")
    if first != -1 and last > first:
        cleaned = cleaned[first : last + 1]
    return cleaned.strip()


def _load_local_hf(model_id: str):
    if model_id in _LOCAL_MODEL_CACHE:
        return _LOCAL_MODEL_CACHE[model_id]
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer

    local_only = os.getenv("IMDAD_HF_LOCAL_ONLY", "1") == "1"
    tok = AutoTokenizer.from_pretrained(model_id, local_files_only=local_only)
    if torch.cuda.is_available():
        mod = AutoModelForCausalLM.from_pretrained(
            model_id,
            dtype=torch.bfloat16,
            device_map="cuda",
            local_files_only=local_only,
        )
    else:
        mod = AutoModelForCausalLM.from_pretrained(model_id, local_files_only=local_only)
    _LOCAL_MODEL_CACHE[model_id] = (tok, mod)
    return tok, mod


def warmup_llm() -> bool:
    """Warm up the configured local LLM and compile CUDA kernels before the first call."""
    provider, _, model, _ = resolve_llm_mode()
    if provider != "local_hf":
        return False
    import torch

    with _LLM_LOCK:
        try:
            tok, mod = _load_local_hf(model)
            ids = tok(["{}"], return_tensors="pt").to(mod.device)
            with torch.no_grad():
                mod.generate(**ids, max_new_tokens=2, do_sample=False)
            return True
        except Exception:
            return False


def _call_llm(caller_turns: list[dict]) -> dict | None:
    provider, base_url, model, api_key = resolve_llm_mode()
    if provider in ("", "stub", "none", "off"):
        return None

    compact_turns = [{"seq": t["seq"], "text": t["text"]} for t in caller_turns]

    try:
        if provider == "local_hf":
            import torch

            with _LLM_LOCK:
                tok, mod = _load_local_hf(model)
                msgs = [
                    {"role": "system", "content": FEW_SHOT_SYSTEM_PROMPT},
                    {"role": "user", "content": json.dumps(compact_turns, ensure_ascii=False)},
                ]
                prompt_text = tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)
                inputs = tok([prompt_text], return_tensors="pt").to(mod.device)
                with torch.no_grad():
                    out = mod.generate(**inputs, max_new_tokens=280, do_sample=False)
                gen = tok.decode(out[0][inputs.input_ids.shape[1] :], skip_special_tokens=True)
            return json.loads(_strip_json_fences(gen))

        if provider == "openai_compat":
            messages = [
                {"role": "system", "content": FEW_SHOT_SYSTEM_PROMPT},
                {"role": "user", "content": json.dumps(compact_turns, ensure_ascii=False)},
            ]

            def _post_openai_compat(target_model: str, include_qwen_reasoning: bool = True) -> dict:
                body_obj = {
                    "model": target_model,
                    "temperature": 0,
                    "max_tokens": 384,
                    "response_format": {"type": "json_object"},
                    "messages": messages,
                }
                if base_url == GROQ_BASE and include_qwen_reasoning and "qwen" in target_model.lower():
                    body_obj["reasoning_effort"] = os.getenv("IMDAD_REASONING_EFFORT", "none")
                    body_obj["reasoning_format"] = "hidden"
                req_body = json.dumps(body_obj).encode("utf-8")
                req = Request(
                    f"{base_url}/chat/completions",
                    data=req_body,
                    headers={
                        "Authorization": f"Bearer {api_key}",
                        "Content-Type": "application/json",
                        "User-Agent": PROVIDER_USER_AGENT,
                    },
                    method="POST",
                )
                try:
                    with open_inference(req, timeout=4.0, model=target_model) as resp:
                        payload = json.loads(resp.read().decode("utf-8"))
                except HTTPError as error:
                    if error.code == 400 and include_qwen_reasoning:
                        error.close()
                        return _post_openai_compat(target_model, include_qwen_reasoning=False)
                    raise
                content = payload["choices"][0]["message"].get("content") or ""
                return json.loads(_strip_json_fences(content))

            try:
                return _post_openai_compat(model)
            except (OSError, HTTPError, ValueError, TypeError, KeyError) as primary_error:
                can_fallback = (
                    base_url == GROQ_BASE
                    and not os.getenv("IMDAD_LLM_MODEL")
                    and model != GROQ_FALLBACK_LLM_MODEL
                    and (not isinstance(primary_error, HTTPError) or primary_error.code in (404, 429, 500, 502, 503))
                )
                if can_fallback:
                    return _post_openai_compat(GROQ_FALLBACK_LLM_MODEL, include_qwen_reasoning=False)
                raise

        if provider == "gemini":
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
            req_body = json.dumps({
                "contents": [{"parts": [{"text": f"{FEW_SHOT_SYSTEM_PROMPT}\nInput: {json.dumps(compact_turns, ensure_ascii=False)}"}]}],
                "generationConfig": {"temperature": 0, "responseMimeType": "application/json"},
            }).encode("utf-8")
            req = Request(url, data=req_body, headers={"Content-Type": "application/json"}, method="POST")
            with urlopen(req, timeout=4.0) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            return json.loads(_strip_json_fences(payload["candidates"][0]["content"]["parts"][0]["text"]))
    except Exception:
        return None
    return None


def _merge_safety_facts(llm_raw: dict, det_raw: dict) -> dict:
    """Protect explicit Urdu safety negations, multi-turn escalations, and non-emergency rules."""
    merged_tags = list(llm_raw.get("tags") or [])
    merged_evidence = list(llm_raw.get("evidence") or [])
    if "crash" in merged_tags and "crash" not in det_raw["tags"] and "fire" in det_raw["tags"]:
        merged_tags = [t for t in merged_tags if t != "crash"]
        merged_evidence = [e for e in merged_evidence if not (isinstance(e, dict) and e.get("field") == "tags.crash")]

    for t in det_raw["tags"]:
        if t not in merged_tags:
            merged_tags.append(t)
    for ev in det_raw["evidence"]:
        merged_evidence.append(ev)

    hazards = dict(llm_raw.get("hazards") or {})
    for hk in ("injury", "fire", "trapped"):
        if det_raw["hazards"][hk] != "unknown":
            hazards[hk] = det_raw["hazards"][hk]

    return {
        "tags": merged_tags,
        "place_text": llm_raw.get("place_text") or det_raw["place_text"],
        "affected": llm_raw.get("affected") if llm_raw.get("affected") is not None else det_raw["affected"],
        "hazards": hazards,
        "explicit_non_emergency": bool(llm_raw.get("explicit_non_emergency") or det_raw["explicit_non_emergency"]),
        "explicit_referral": bool(llm_raw.get("explicit_referral") or det_raw["explicit_referral"]),
        "evidence": merged_evidence,
    }


def _normalize_facts(raw: dict, caller_turns: list[dict]) -> dict:
    """Validate verbatim caller quotes and normalize raw extracted facts without dispatch mapping."""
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
            and type(seq) is int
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

    tags = []
    for t in raw.get("tags") or []:
        if t in ALLOWED_TAGS and f"tags.{t}" in ev_fields and t not in tags:
            tags.append(t)

    raw_hazards = raw.get("hazards") or {}
    hazards = {}
    for hk in ("injury", "fire", "trapped"):
        val = raw_hazards.get(hk, "unknown")
        if val in ("reported", "denied") and f"hazards.{hk}" in ev_fields:
            hazards[hk] = val
        else:
            hazards[hk] = "unknown"

    fire_tag_had_evidence = "fire" in tags
    if hazards["fire"] == "denied" and "fire" in tags:
        tags.remove("fire")

    place_text = raw.get("place_text")
    if not (isinstance(place_text, str) and place_text.strip() and "place_text" in ev_fields):
        place_text = None

    affected = raw.get("affected")
    if not (type(affected) is int and affected >= 0 and "affected" in ev_fields):
        affected = None

    return {
        "through_seq": through_seq,
        "tags": tags,
        "place_text": place_text,
        "affected": affected,
        "hazards": hazards,
        "evidence": valid_evidence,
        "ev_fields": ev_fields,
        "fire_tag_suppressed": hazards["fire"] == "denied" and fire_tag_had_evidence,
        "explicit_referral": raw.get("explicit_referral"),
        "explicit_non_emergency": raw.get("explicit_non_emergency"),
    }


def _validate_and_map(raw: dict, caller_turns: list[dict], revision: int) -> dict:
    norm = _normalize_facts(raw, caller_turns)
    through_seq = norm["through_seq"]
    tags = list(norm["tags"])
    place_text = norm["place_text"]
    affected = norm["affected"]
    hazards = norm["hazards"]
    valid_evidence = norm["evidence"]
    ev_fields = norm["ev_fields"]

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
    elif norm["explicit_referral"] and "action" in ev_fields:
        action = "review_referral"
        urgency = "standard_review"
        add_rule(None, "explicit_referral")
    elif norm["explicit_non_emergency"] and "action" in ev_fields:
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
    """Assess final caller turns using configured LLM (merged with safety rules) or deterministic rules."""
    if os.getenv("IMDAD_ANALYSIS_DISABLED") == "1":
        return None
    caller_turns = [t for t in turns if t.get("role") == "caller" and isinstance(t.get("text"), str) and t["text"].strip()]
    if not caller_turns:
        return None
    det_raw = _extract_deterministic(caller_turns)
    llm_raw = _call_llm(caller_turns)
    raw = _merge_safety_facts(llm_raw, det_raw) if llm_raw is not None else det_raw
    return _validate_and_map(raw, caller_turns, next_revision)
