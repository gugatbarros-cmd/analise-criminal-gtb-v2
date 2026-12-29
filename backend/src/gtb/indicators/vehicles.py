"""Veículos apreendidos e recuperados, reconhecidos principalmente pelo relato da ocorrência.

O CAD não tem campo próprio para o veículo apreendido: a tipificação cobre só uma parte dos
casos. A leitura é feita por frase, exigindo que a ação recaia sobre o veículo (e não sobre o
escapamento, o som ou o condutor). O resultado é uma aproximação auditável, com o trecho usado.
"""

import json
import re
from functools import lru_cache

from gtb.indicators.rules import _event_column, key, plain

VEHICLE_STATUSES = {
    "recuperado": "Recuperado de roubo ou furto",
    "apreendido": "Apreendido ou recolhido",
    "liberado": "Não ficou apreendido: liberado ou sem meios de remoção",
    "conferir": "A conferir: relato sem desfecho claro",
}
VEHICLE_COUNTED = ("recuperado", "apreendido")
# Separa o motivo do trecho do relato; a cópia online leva só o motivo.
EVIDENCE_MARK = " · Trecho: "

_MOTOR = (r"(?:(?<!fluxo de )(?<!trafego de )veiculos?|motos?(?! ?[ge] ?\d)|motocicletas?|motonetas?|ciclomotor(?:es)?|cinquentinhas?|carros?|automove(?:l|is)|"
          r"caminhonetes?|camionetes?|camionetas?|caminhao|caminhoes|onibus|micro-?onibus|carretas?|tratore?s?|triciclos?|quadriciclos?)")
_VEHICLE = rf"\b{_MOTOR}\b"
_THING = (r"(?:escapamentos?|escapes?|descargas?|canos?|som|aparelhos?|paredao|caixas?|retrovisor(?:es)?|chaves?|celular(?:es)?|"
          r"armas?|revolver|pistola|espingarda|municoes|drogas?|substancias?|entorpecentes?|material|materiais|"
          r"equipamentos?|capacetes?|documentos?|crlv|cnh|dinheiro|objetos?|placas?|animal|animais|pecas?|"
          r"condutor(?:es|a|as)?|autor(?:es|a|as)?|individuos?|homem|homens|mulher|menor(?:es)?|adolescentes?|suspeitos?|"
          r"envolvidos?|partes?|vitimas?|senhora?|ocupantes?|motoristas?|motociclistas?|pilotos?|garupas?|passageir[oa]s?|proprietari[oa]s?|infrator(?:es)?|pessoas?)")
_FEMININE = (r"^(?:descarga|caixa|chave|arma|pistola|espingarda|munic|droga|substancia|cnh|placa|peca|condutora|autora|"
             r"mulher|parte|vitima|senhora|passageira|proprietaria|pessoa|moto|camion|caminhonete|carreta|cinquentinha)")
_BE = (r"(?:foi|foram|ficou|ficaram|ficando|fica|sendo|esta|este|estes|estas|restou|permaneceu|permaneceram|permanecendo|"
       r"encontra-?\s?se|era|ter sido|tenha sido|tendo sido|havia sido)")
_CUSTODY = (r"(?:patio|cisps?|c\.i\.s\.p|delegacia|central de (?:flagrantes|policia)|policia civil|\bpc\b|detran|deposito|"
            r"gpm|\d* ?bpm|batalhao|quartel|pelotao|companhia|\bcia\b|dprf|\bprf\b|bprv|dp\b|deplan|centro integrado)")
_SEIZED = r"(?:apreendid[oa]s?|recolhid[oa]s?|guinchad[oa]s?|retid[oa]s?)"
_MOVED = r"(?:removid[oa]s?|encaminhad[oa]s?|conduzid[oa]s?|levad[oa]s?|apresentad[oa]s?|entregues?|deixad[oa]s?)"
_NOT_DONE = re.compile(
    r"(?:falta|ausencia|indisponibilidade|inexistencia|carencia|insuficiencia) (?:de|do|dos|da|total de) (?:\w+ ){0,2}"
    r"(?:meios?|guinchos?|transportes?|reboques?|condicoes|material|equipamento|recursos?|viatura|caminhao)|"
    r"nao (?:foi |ser |era |sendo |houve |havia |haver |havendo |ha |ter |tinha |dispor |dispunha |pode |poder |ficou |foram |teve |"
    r"se |possuir |possuia |havido )?(?:possivel|meios?|como|guincho|condicoes|recolhid|apreendid|removid|retid|apreensao|remocao|"
    r"recolhimento|ser (?:recolhid|removid|apreendid)|dispor|dispunha)|"
    r"impossibili\w+|deveria (?:ser|ter)|sem (?:meios|guincho|condicoes de)")
_DENIED = re.compile(r"\b(?:nao|nem|tampouco|sem|falta|ausencia|impossib\w+|deveria|liberad[oa])\b")
_RELEASED = (r"(?:liberad[oa]s?|devolvid[oa]s?|restituid[oa]s?|entregues? (?:aos? cuidados d[eoa]s? |(?:aos?|as?|para|por) )(?:\w+ ){0,2}"
             r"(?:senhora?|sra?|condutora?|proprietari[oa]|espos[oa]|familiar(?:es)?|pai|mae|irmao?|filh[oa]|responsavel|"
             r"habilitad[oa]|pessoa|don[oa]|vitima))")
_THEFT = r"(?:roub(?:o|os|ad[oa]s?)|furt(?:o|os|ad[oa]s?)|subtraid[oa]s?)"
_ACCIDENT = r"acidente|colis|abalroamento|capotamento|tombamento|queda de moto|choque|atropel|saida de pista"
_JUDICIAL = re.compile(rf"\bbusca e apreensao(?: \w+){{0,8}}? {_MOTOR}|\boficial(?:a)? de justica")
_PERSON = (r"(?:condutor(?:es|a)?|autor(?:es|a)?|individuos?|homem|homens|mulher|menor(?:es)?|suspeit[oa]s?|envolvid[oa]s?|"
           r"senhora?|passageir[oa]|infrator(?:es)?|conduzid[oa]|abordad[oa]s?|nacional)")
# Denúncia ou informação recebida: só vale se outra frase confirmar o encontro do veículo.
_TIP = re.compile(r"\bdenuncia|informacoes de que|informacao de que|informando que|dando conta|recebeu informac|segundo informac|"
                  r"solicitante|acionad[oa]s? (?:via|pel|para)|foi repassad")
_NUMBERS = {"dois": 2, "duas": 2, "tres": 3, "quatro": 4, "cinco": 5, "seis": 6, "sete": 7, "oito": 8,
            "nove": 9, "dez": 10}
_COUNT = re.compile(rf"\b(0?[2-9]|1\d|20|{'|'.join(_NUMBERS)})\b(?:\s*\(\s*\w+\s*\))?\s+(?:\w+\s+)?{_MOTOR}\b")
_TYPES = (
    ("Motocicleta", (r"\b(?:motos?|motocicletas?|motonetas?|ciclomotor(?:es)?|cinquentinhas?|triciclos?|"
                    r"(?:honda )?(?:cg|biz|bros|pop|fan|titan|xre|nxr|twister|ybr|fazer|factor|crosser|shineray)\b)")),
    ("Caminhão ou ônibus", r"\b(?:caminhao|caminhoes|carretas?|onibus|micro-?onibus|tratore?s?)\b"),
    ("Automóvel", (r"\b(?:carros?|automove(?:l|is)|caminhonetes?|camionetes?|camionetas?|gol|uno|palio|corsa|celta|onix|"
                  r"strada|saveiro|hilux|fiesta|siena|voyage|fox|ka|hb20|corolla|civic|s10|toro|argo|mobi|kwid|sandero)\b")),
)


_QUICK = re.compile(r"ve[ií]c|mot[oc]|carr|autom[oó]|cam[ií]|[oôÔ]nibus|cinquentinha|trator|cicl", re.IGNORECASE)


def _feminine(word: str) -> bool:
    return bool(re.search(_FEMININE, word))


def _narratives(row: dict) -> list[str]:
    """Relatos da guarnição. O atendimento inicial é a versão do solicitante e não prova o desfecho."""
    skip = ("natureza", "tipificacao", "tipicidade", "classificacao", "solucao", "atendimentoinicial",
            "tipodeocorrencia", "tipododespacho", "informadic", "situacao")
    texts, seen = [], set()
    for column, value in row.items():
        if not value or str(column).startswith("__siopm") or not _event_column(column):
            continue
        if any(term in key(column) for term in skip):
            continue
        if value in seen:
            continue
        seen.add(value)
        text = plain(value)
        if text and text not in texts:
            texts.append(text)
    return texts


def _sentences(text: str) -> list[str]:
    return [part.strip() for part in re.split(r"(?<!\bn)(?<!\bart)(?<!\bsr)(?<!\bsra)[.;!?](?!\d)", text) if part.strip()]


def _about_vehicle(sentence: str, vehicle: re.Match, participle: re.Match) -> bool:
    """A ação recai sobre o veículo, e não sobre peça, objeto ou pessoa citada junto."""
    between = sentence[vehicle.end():participle.start()]
    feminine = bool(re.search(r"as?$", participle.group(0)))
    neutral = participle.group(0).startswith("entregue")
    rivals = [match.group(0) for match in re.finditer(rf"\b{_THING}\b", between)]
    # "escapamento do veículo foi recolhido", "condutor da moto foi conduzido"
    owner = re.search(rf"\b({_THING})(?: \w+){{0,2}} d[eoa]s? (?:\w+ )?$", sentence[:vehicle.start()])
    if owner:
        rivals.append(owner.group(1))
    if re.search(r"\b(?:removid|retirad)[oa]s? d[oe]s? $", sentence[:vehicle.start()]):
        return False  # "o som foi removido do veículo e apreendido"
    if not rivals:
        return True
    agrees = _feminine(vehicle.group(0)) == feminine
    return not neutral and agrees and all(_feminine(rival) != feminine for rival in rivals)


def _acted(sentence: str, action: str, gap: int = 90, chained: bool = False) -> re.Match | None:
    """Veículo como alvo da ação: "a moto foi apreendida" ou "foi apreendida a moto"."""
    vehicles = list(re.finditer(_VEHICLE, sentence))
    if not vehicles:
        return None
    for participle in re.finditer(rf"\b{action}\b", sentence):
        before = [item for item in vehicles if item.end() <= participle.start() and participle.start() - item.end() <= gap]
        between = sentence[before[-1].end():participle.start()] if before else ""
        if _DENIED.search(between if before else sentence[max(0, participle.start() - 40):participle.start()]):
            continue
        if before and chained and re.search(r"\be (?:\w+ )?$", between) and _about_vehicle(sentence, before[-1], participle):
            return participle
        linked = before and (re.search(rf"\b{_BE}\b(?: \w+){{0,4}},? ?(?:\w+ )?(?:e )?$", between)
                             or re.fullmatch(r"[\s,]*(?:devidamente |ja |tambem )?", between))
        if linked and _about_vehicle(sentence, before[-1], participle):
            return participle
        # "foi apreendida uma motocicleta", "sendo recolhido o veículo"
        if re.match(rf"\s+(?:(?:tambem|pela guarnicao|no local|juntamente com|apenas) )?(?:(?:o|a|os|as|um|uma|dois|duas|tres|\d+|"
                    rf"referid[oa]s?|mencionad[oa]s?|citad[oa]s?|respectiv[oa]s?) ){{0,3}}{_MOTOR}\b", sentence[participle.end():]) and not re.search(
                    r"\b(?:haviam?|tinham?|teriam?|ja) (?:\w+ )?$", sentence[:participle.start()]):
            return participle
    return None


def _count(sentence: str) -> int:
    values = [_NUMBERS.get(match.group(1)) or int(match.group(1)) for match in _COUNT.finditer(sentence)]
    return max(values, default=1)


def _snippet(sentence: str, at: int) -> str:
    start, end = max(0, at - 110), min(len(sentence), at + 110)
    return ("…" if start else "") + sentence[start:end].strip() + ("…" if end < len(sentence) else "")


def _vehicle_type(evidence: str, text: str) -> str:
    for source in (evidence, text):
        found = [(match.start(), label) for label, pattern in _TYPES if (match := re.search(pattern, source))]
        if found:
            return min(found)[1]
    return "Não especificado"


def _recovery(sentence: str, text: str) -> tuple[int, str] | None:
    if re.search(r"(?:ja|anteriormente) (?:havia|tinha|teria|foi|fora|havendo)(?: \w+){0,2} recuperad|"
                 r"(?:intuito|fim|objetivo|tentativa|finalidade) de (?:\w+ (?:e|a) )?(?:recuperar|recuperacao|localizar)|"
                 r"\b(?:fosse|seja|ser)(?: \w+){0,3} recuperad", sentence):
        return None
    found = _acted(sentence, r"recuperad[oa]s?")
    if found:
        return found.start(), "Relato: veículo recuperado"
    found = re.search(rf"\brecuper(?:acao d[eoa]s?|ou|aram|ando) (?:\w+ ){{0,3}}{_MOTOR}\b", sentence)
    if found and not re.search(r"\b(?:para|nao|sem|nem) (?:\w+ ){0,2}$", sentence[:found.start()]):
        return found.start(), "Relato: recuperação do veículo"
    found = re.search(rf"\b(?:consegui\w+|logr\w+ exito em|foi possivel) (?:\w+ e )?recuperar (?:\w+ ){{0,3}}{_MOTOR}\b", sentence)
    if found:
        return found.start(), "Relato: recuperação do veículo"
    if not re.search(_VEHICLE, sentence) or _TIP.search(sentence):
        return None
    # Queixa ou restrição de roubo/furto confirmada na consulta do veículo.
    for found in re.finditer(rf"\b(?:queixas?|restric(?:ao|oes)|registros?|produto|objeto|alerta|"
                             rf"(?:vinculad|associad)[oa] a uma ocorrencia) (?:\w+ ){{0,3}}{_THEFT}\b", sentence):
        prefix = sentence[max(0, found.start() - 70):found.start()]
        if re.search(rf"\b{_PERSON}\b(?: \w+){{0,4}} $", prefix):
            continue  # antecedente do suspeito, não do veículo
        if re.search(r"\b(?:nao|sem|nenhum\w*|nada|negativ\w+|inexist\w+|livre|verificar|averiguar|saber|possivel|suspeita|"
                     r"registrar|registrou|registrado|fazer|confeccao|confeccionar)\b", prefix):
            continue
        return found.start(), "Relato: veículo com queixa de roubo ou furto"
    found = _acted(sentence, r"(?:localizad[oa]s?|encontrad[oa]s?|abandonad[oa]s?)")
    if found and not re.search(r"\b(?:nada|tampouco|nem|nao|nenhum\w*)\b", sentence[:found.start()]) and not re.match(
            rf" (?:o|a|os|as|um|uma) {_PERSON}\b", sentence[found.end():]) and re.search(
            rf"\b{_MOTOR} (?!utilizad|usad)(?:\w+ ){{0,3}}{_THEFT}\b|\b(?:roubo|furto|roubad[oa]|furtad[oa]|subtraiu|subtrairam|levaram|levou) "
            rf"(?:\w+ ){{0,3}}{_MOTOR}\b", text):
        return found.start(), "Relato: veículo roubado ou furtado localizado"
    return None


def _seizure(sentence: str, accident: bool, judicial: bool) -> tuple[int, str] | None:
    found = _acted(sentence, _SEIZED)
    if found:
        return found.start(), "Relato: veículo apreendido ou recolhido"
    if _NOT_DONE.search(sentence):
        return None
    if judicial:
        found = re.search(r"\b(?:o bem|o mesmo|a mesma|este|esta) (?:foi |sendo |ficou )(?:\w+ )?(?:apreendid|recolhid|removid|entregue a[o]? oficial)", sentence)
        if found:
            return found.start(), "Relato: veículo apreendido por ordem judicial"
    found = re.search(rf"\b(?:apreendeu|apreenderam|recolheu|recolheram|apreendemos|recolhemos) (?:\w+ ){{0,3}}{_MOTOR}\b", sentence)
    if found:
        return found.start(), "Relato: guarnição apreendeu o veículo"
    found = re.search(r"\b(?:auto|termo|crr|recibo) (?:\w+ ){0,3}retirada\b(?! de assinatura)|"
                      rf"\b(?:auto|termo|recibo) (?:\w+ ){{0,3}}(?:recolhimento|apreensao|remocao)(?: \w+){{0,3}} {_MOTOR}\b", sentence)
    if found:
        return found.start(), "Relato: auto de retirada ou recolhimento do veículo"
    found = re.search(rf"\b(?:apreensao|recolhimento|remocao) (?:e \w+ )?d[eoa]s? (?:\w+ ){{0,2}}{_MOTOR}\b", sentence)
    if found and not (accident and "remocao" in found.group(0)):
        # Só o ato realizado: "mandado de busca e apreensão", "para apreensão" e "posterior remoção" não bastam.
        prefix = sentence[max(0, found.start() - 60):found.start()]
        if not re.search(r"\bbusca e $|\bpara\b|posterior|solicit|necessari|necessidade|\bseria\b|\bsera\b|deveria|tratava|"
                         r"referente|\bcaso\b|guincho|aguard|relacionad|denuncia|legislacao|preve|"
                         r"\bboletim (?:\w+ ){0,3}$", prefix) and not re.search(r"\bdia anterior\b", sentence[found.end():]):
            return found.start(), "Relato: apreensão ou remoção do veículo realizada"
    for found in re.finditer(rf"\b{_MOVED}\b", sentence):
        place = re.match(rf"(?:[\s,]+\w+){{0,4}}?[\s,]+(?:a|ao|aos|para|ate|no|na|pela|pelo)\s+(?:\w+\s+){{0,3}}?{_CUSTODY}", sentence[found.end():])
        if place and found.group(0).startswith("removid") and _acted(sentence, r"removid[oa]s?"):
            return found.start(), "Relato: veículo removido para a unidade policial"
    return None


def _held(sentence: str) -> tuple[int, str] | None:
    """O veículo ficou no CISP, no pátio ou à disposição da polícia civil."""
    if _NOT_DONE.search(sentence):
        return None
    found = re.search(rf"{_VEHICLE}(?: [\w/-]+){{0,8}}?,? (?:ficou|ficando|ficaram|permaneceu|permanecendo|permaneceram)"
                      rf"(?: \w+){{0,3}} (?:n[oa]|a disposicao|sob)(?: \w+){{0,4}} (?:{_CUSTODY}|custodia|justica|autoridade)", sentence)
    if found and not re.search(rf"\b{_THING}\b", found.group(0)) and not re.search(
            rf"\b(?:{_THING}(?: \w+){{0,2}}|removid[oa]|retirad[oa]) d[eoa]s? $", sentence[:found.start()]):
        return found.start(), "Relato: veículo ficou na unidade policial"
    return None


def _taken(sentence: str) -> tuple[int, str] | None:
    """Levado ao pátio ou ao CISP, sem dizer se ficou apreendido."""
    if _NOT_DONE.search(sentence):
        return None
    found = _acted(sentence, _MOVED)
    place = found and re.search(rf"\b(?:a|ao|para|ate|no|na)\s+(?:\w+\s+){{0,3}}?({_CUSTODY})", sentence[found.end():found.end() + 70])
    return (found.start(), place.group(1)) if place else None


def _reason(row: dict, text: str) -> str:
    classification = plain(" ".join(str(value) for column, value in row.items() if value and any(
        term in key(column) for term in ("natureza", "tipificacao", "tipicidade", "classificacao"))))
    if _JUDICIAL.search(text):
        return "Busca e apreensão judicial"
    if re.search(r"adulteracao de sinal|receptacao", classification) or re.search(
            r"(?:chassi|sinal identificador|sinais identificadores|numeracao|motor|placa)(?: \w+){0,6} "
            r"(?:adulterad|suprimid|raspad|remarcad|clonad|divergen)", text):
        return "Adulteração ou receptação"
    if re.search(r"codigo penal|drogas|desarmamento|maria da penha", classification):
        return "Ligado a outro crime"
    if re.search(_ACCIDENT, classification):
        return "Recolhido após acidente"
    if re.search(r"transito|infracoes", classification) or re.search(
            r"\baits?\b|autos? de infrac|licenciamento|licenciad|\bcnh\b|\bctb\b|inabilitad", text):
        return "Infração de trânsito"
    return "Averiguação ou outros motivos"


def vehicle_outcome(row: dict) -> dict | None:
    """Desfecho do veículo na ocorrência; None quando não há apreensão ou recuperação em questão."""
    if not any(isinstance(value, str) and _QUICK.search(value) for value in row.values()):
        return None  # sem veículo citado: evita normalizar o relato inteiro
    solution = plain(" ".join(str(value) for column, value in row.items() if value and "solucao" in key(column)))
    if re.search(r"cancelad|duplicidade|duplicad|\btrote\b|improcedente", solution):
        return None
    texts = _narratives(row)
    classification = plain(" ".join(str(value) for column, value in row.items() if value and any(
        term in key(column) for term in ("natureza", "tipificacao", "tipicidade", "classificacao"))))
    accident = bool(re.search(_ACCIDENT, classification))
    ranking = {"recuperado": 4, "apreendido": 3, "liberado": 2, "conferir": 1}
    best: dict | None = None
    for text in texts:
        current = _read(text, accident)
        if current and (best is None or ranking[current["status"]] > ranking[best["status"]]):
            best = dict(current)
        elif current and best and current["status"] == best["status"]:
            best["quantity"] = max(best["quantity"], current["quantity"])  # cópias do mesmo relato não somam
    everything = " ".join(texts)
    if best is None:
        if re.search(r"veiculo encontrado\s*/\s*recuperado", classification):
            best = {"status": "conferir", "reason": "Tipificação de veículo encontrado ou recuperado, sem confirmação no relato",
                    "quantity": 1, "evidence": ""}
        else:
            return None
    best["kind"] = ("Roubo ou furto" if best["status"] == "recuperado" else _reason(row, everything))
    best["type"] = _vehicle_type(best["evidence"], everything)
    best["label"] = VEHICLE_STATUSES[best["status"]]
    return best


@lru_cache(maxsize=16384)
def _read(text: str, accident: bool) -> dict | None:
    if not re.search(_VEHICLE, text):
        return None
    sentences = _sentences(text)
    judicial = bool(_JUDICIAL.search(text))
    recovered_before = bool(re.search(r"\b(?:ja|anteriormente) (?:havia|tinha|teria|foi|fora)(?: \w+){0,2} recuperad", text))
    seized = held = taken = tip = released = failed = None
    for index, sentence in enumerate(sentences):
        recovery = None if recovered_before else _recovery(sentence, text)
        if recovery:
            return _result("recuperado", recovery, sentence)
        action = _seizure(sentence, accident, judicial)
        if action:
            seized = seized or (index, action, sentence)
        if not action and (stay := _held(sentence)):
            held = held or (index, stay, sentence)
        if not action and not held and (moved := _taken(sentence)):
            if moved[1] in {"patio", "detran", "deposito"}:
                held = (index, (moved[0], "Relato: veículo levado ao pátio"), sentence)
            else:
                taken = taken or (index, (moved[0], "Relato: veículo levado à unidade policial, sem dizer se ficou apreendido"), sentence)
        if _TIP.search(sentence) and re.search(rf"\b{_MOTOR} (?:\w+ ){{0,3}}(?:queixa|restricao|registro|produto) de {_THEFT}", sentence):
            tip = tip or (0, "Relato: informação de veículo roubado ou furtado, sem confirmar que foi localizado")
        if found := _acted(sentence, _RELEASED, chained=True):
            released = (index, (found.start(), "Relato: veículo liberado"), sentence)
        if (missing := _NOT_DONE.search(sentence)) and re.search(
                r"remo[cv]|recolh|apreen|guinch|patio|meios", sentence) and (
                re.search(_VEHICLE, sentence) or re.search("guincho", sentence)):
            failed = failed or (index, (missing.start(), "Relato: sem meios de remover ou não recolhido"), sentence)
    seized = seized or held
    if seized:
        if released and released[0] >= seized[0] and _count(" ".join(sentences)) == 1:
            return _result("liberado", released[1], released[2])
        return _result("apreendido", seized[1], seized[2])
    if failed:
        return _result("liberado", failed[1], failed[2])
    if taken and not released:
        return _result("conferir", taken[1], taken[2])
    if tip:
        return _result("conferir", tip, text)
    pending = re.search(rf"\b(?:apreensao|recolhimento) (?:\w+ ){{0,3}}{_MOTOR}\b", text)
    if pending and not released:
        return _result("conferir", (pending.start(), "Relato cita apreensão do veículo sem confirmar o desfecho"), text)
    return None


def vehicle_labels(row: dict) -> list[str]:
    """Marcadores guardados na importação; "Veiculos" reúne só os casos contados."""
    outcome = vehicle_outcome(row)
    if not outcome:
        return []
    return (["Veiculos"] if outcome["status"] in VEHICLE_COUNTED else []) + [f"Veiculo:{outcome['status']}"]


def vehicle_evidence(raw: str, with_text: bool = True) -> str:
    outcome = vehicle_outcome_json(raw)
    if not outcome:
        return ""
    quantity = f" · {outcome['quantity']} veículos" if outcome["quantity"] > 1 else ""
    summary = f"{outcome['label']} · {outcome['kind']} · {outcome['type']}{quantity} · {outcome['reason']}"
    return summary + (f"{EVIDENCE_MARK}{outcome['evidence']}" if with_text and outcome["evidence"] else "")


def _result(status: str, action: tuple[int, str], sentence: str) -> dict:
    return {"status": status, "reason": action[1], "quantity": _count(sentence),
            "evidence": _snippet(sentence, action[0])}


@lru_cache(maxsize=8192)
def vehicle_outcome_json(raw: str) -> dict | None:
    """Mesma leitura a partir da linha guardada; o cache evita reler o relato a cada recorte."""
    return vehicle_outcome(json.loads(raw))
