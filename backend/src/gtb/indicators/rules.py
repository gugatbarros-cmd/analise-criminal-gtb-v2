"""Classificações explícitas; cada fonte preserva sua unidade estatística."""

import re
import unicodedata
from datetime import date, datetime, timedelta
from functools import lru_cache

from gtb.indicators.domestic_legacy import DROP_COMBINING
from gtb.indicators.domestic_legacy import classify as classify_domestic_legacy


@lru_cache(maxsize=8192)
def _cached_plain(text: str) -> str:
    if not text.isascii():
        text = unicodedata.normalize("NFKD", text).translate(DROP_COMBINING)
    return re.sub(r"\s+", " ", text.lower()).strip()


def plain(value: object) -> str:
    # A mesma linha passa por várias regras: o cache evita normalizar o mesmo relato muitas vezes.
    return _cached_plain(str(value or ""))


@lru_cache(maxsize=16384)
def _cached_key(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", plain(value))


def key(value: object) -> str:
    # Nomes de coluna se repetem em todas as linhas: o cache evita normalizar o mesmo texto milhões de vezes.
    return _cached_key(value) if isinstance(value, str) else re.sub(r"[^a-z0-9]+", "", plain(value))


def meaningful(value: object) -> bool:
    text = plain(value)
    return bool(text) and not re.search(
        r"desconhecid|indeterminad|nao identificad|nao informad|sem (?:nome|identifica)|ignorad",
        text,
    )


def domestic_triage(row: dict[str, str]) -> dict[str, str]:
    return classify_domestic_legacy(row)


def mvi_instrument(value: str) -> str:
    """Agrupa apenas o meio explicitamente informado; texto narrativo requer revisão."""
    text = plain(value)
    if not text or re.search(r"nao informad|nao identificad|ignorado|indeterminad|^outros?(?: meios?)?$", text):
        return "Não identificado"
    if re.search(r"arma de fogo|pistola|revolver|espingarda|garrucha|fuzil|carabina|"
                 r"submetralhadora|\bdisparo\b|\btiro\b|\bpaf\b", text):
        return "Arma de fogo"
    if re.fullmatch(r"(?:a\.?\s*)?branca", text) or re.search(r"arma branca|perfuro.?cortante|perfurante|\bfaca\b|\bfacao\b|"
                 r"canivete|punhal|foice|machado|estilete|tesoura", text):
        return "Arma branca"
    if re.search(r"objeto contundente|instrumento contundente|contundente|paulada|"
                 r"pedrada|porrete|martelo|pedra|madeira|garrafa|asfixia|"
                 r"estrangulamento|enforcamento|sufocamento|esganadura|"
                 r"agressao fisica|espancamento|atropelamento|veiculo|"
                 r"intoxicacao|veneno|explosivo|queimadura|incendio|\bfogo\b", text):
        return "Outros meios"
    return "Não identificado"


@lru_cache(maxsize=512)
def _event_column(column: str) -> bool:
    terms = ("natureza", "tipificacao", "tipicidade", "classificacao", "solucao", "relato",
             "historico", "narrativa", "descricao", "complemento", "providencia", "desfecho",
             "modalidade", "acao", "texto", "boletim", "atendimentoinicial", "informadic",
             "tipodeocorrencia", "tipododespacho")
    name = key(column)
    return any(term in name for term in terms)


def event_text(row: dict) -> str:
    """Inclui os campos narrativos CAD sem usar nomes e contatos como evidência."""
    return " ".join(str(value) for column, value in row.items() if value and
                    not column.startswith('__siopm') and _event_column(column))


WARRANT_STATUSES = {
    "cumprido_conducao": "Cumprido com prisão ou condução",
    "cumprido": "Cumprido sem condução",
    "nao_localizado": "Não cumprido: alvo não localizado",
    "fuga": "Não cumprido: fuga do alvo",
    "pendente": "Pendente ou apenas expedido",
    "sem_confirmacao": "Sem confirmação do cumprimento",
    "descartado": "Cancelado, duplicado ou trote",
}
WARRANT_EXECUTED = {"cumprido_conducao", "cumprido"}
WARRANT_KINDS = (
    ("Prisão", (r"mandado\s+de\s+prisao|prisao\s+(?:preventiva|temporaria|civil|definitiva)|recaptura|"
                r"regressao\s+de\s+regime|foragido|guia\s+de\s+recolhimento")),
    ("Busca e apreensão", r"busca\s+e\s+apreensao|mandado\s+de\s+busca"),
    ("Internação de adolescente", r"internacao|apreensao\s+de\s+(?:menor|adolescente)|\bmse\b"),
    ("Medida protetiva", r"afastamento\s+do\s+lar|medida\s+protetiva"),
    ("Condução coercitiva ou intimação", r"conducao\s+coercitiva|intimacao|citacao|notificacao\s+judicial"),
    ("Reintegração de posse", r"reintegracao\s+de\s+posse|despejo"),
)
_CLASSIFICATION = ("natureza", "tipificacao", "tipicidade", "classificacao", "tipodeocorrencia", "tipododespacho")
_TARGET = r"(?:alvo|acusad[oa]|individuo|foragid[oa]|procurad[oa]|reu|investigad[oa]|nacional|suspeit[oa]|apenad[oa]|requerid[oa])"


def _joined(row: dict, *terms: str, exclude: tuple[str, ...] = ()) -> str:
    return plain(" ".join(str(value) for column, value in row.items() if value and not column.startswith("__siopm")
                          and any(term in key(column) for term in terms)
                          and not any(term in key(column) for term in exclude)))


def warrant_kind(text: str) -> str:
    return next((label for label, pattern in WARRANT_KINDS if re.search(pattern, text)), "Não especificado")


def warrant_outcome(row: dict[str, str]) -> dict[str, str] | None:
    """Desfecho de um mandado citado na ocorrência; None quando não há mandado.

    A ordem importa: descarte, solução do CAD, alvo não localizado, confirmação no relato,
    tipificação de cumprimento, pendência e, por fim, falta de confirmação.
    """
    everything = plain(event_text(row))
    if "mandado" not in everything:
        return None
    classification = _joined(row, *_CLASSIFICATION)
    solution = _joined(row, "solucao", "desfecho", "providencia")
    narrative = plain(" ".join(str(value) for column, value in row.items() if value and not column.startswith("__siopm")
                               and _event_column(column)
                               and not any(term in key(column) for term in _CLASSIFICATION)))
    kind = warrant_kind(everything)

    def result(status: str, reason: str) -> dict[str, str]:
        return {"status": status, "label": WARRANT_STATUSES[status], "kind": kind, "reason": reason}

    if re.search(r"cancelad|duplicidade|duplicad|\btrote\b|improcedente", solution):
        return result("descartado", "Solução do CAD: ocorrência cancelada, duplicada ou trote")
    if re.search(r"fuga\s+do", solution):
        return result("fuga", "Solução do CAD: fuga do infrator ou envolvido")
    if re.search(r"nada\s+constatado|endereco\s+nao\s+localizado", solution):
        return result("nao_localizado", "Solução do CAD: nada constatado ou endereço não localizado")
    taken = re.search(r"\b(?:pres[oa]s?|capturad[oa]|prisao\s+efetuada|conduzid[oa]|recolhid[oa]|"
                      r"apresentad[oa]\s+(?:na|a)\s+(?:delegacia|autoridade)|encaminhad[oa]\s+(?:a|ao|para)\s+"
                      r"(?:delegacia|central|presidio|cadeia|unidade))\b", narrative) \
        or re.search(r"conduziu\s+a\s+ocorrencia", solution)
    # Sinais no relato só valem sem prisão ou condução ("não estava, mas foi localizado e preso").
    not_done = re.search(r"mandado\b.{0,80}\bnao\s+(?:foi\s+)?(?:cumprid|executad|realizad)|"
                         r"\bnao\s+(?:foi\s+)?(?:possivel\s+)?(?:cumprir|executar|dar\s+cumprimento)", narrative)
    absent = not_done or re.search(
        rf"{_TARGET}.{{0,60}}\bnao\s+(?:foi\s+|foram\s+|era\s+)?(?:localizad|encontrad)|"
        rf"\bnao\s+(?:foi\s+|foram\s+)?(?:localizad|encontrad)[oa]s?\s+(?:o|a|os|as)?\s*{_TARGET}|"
        r"\bnao\s+(?:estava|se\s+encontrava|se\s+achava|reside|mora|residia|morava)\b|"
        r"\b(?:se\s+)?mudou\b|\bninguem\s+(?:atendeu|em\s+casa|no\s+local)|"
        r"\b(?:casa|imovel|residencia)\s+(?:estava\s+)?fechad[oa]|\bsem\s+exito\b|\binfrutifer|"
        r"\b(?:evadiu|fugiu|empreendeu\s+fuga|evadid[oa])\b", narrative)
    # Na busca e apreensão, a ausência do morador ou a busca sem achados não impede o cumprimento confirmado.
    search_done = kind == "Busca e apreensão" and re.search(
        r"\b(?:cumprimento|execucao)\s+(?:d[eo]s?|ao|a)\s+(?:um\s+)?mandados?\b|"
        r"\bmandados?\b.{0,100}\b(?:cumprid[oa]s?|executad[oa]s?)\b|\bbusca\s+(?:foi\s+)?(?:realizad|efetuad|feita)", narrative)
    if absent and not taken and (not_done or not search_done):
        escaped = re.search(r"evadiu|fugiu|empreendeu\s+fuga|evadid", absent.group(0))
        return result("fuga" if escaped else "nao_localizado",
                      "Relato: alvo em fuga" if escaped else "Relato: alvo ausente, não localizado ou mandado não cumprido")
    confirmed = (
        (r"\b(?:cumprimento|execucao)\s+(?:d[eo]s?|ao|a)\s+(?:um\s+)?mandados?\b", "Relato: cumprimento ou execução de mandado"),
        (r"\b(?:deu|foi\s+dado|dado|demos|deram)\s+cumprimento\s+ao\s+mandado\b", "Relato: cumprimento confirmado"),
        (r"\bmandados?\b.{0,100}\b(?:cumprid[oa]s?|executad[oa]s?|efetivad[oa]s?|concluid[oa]s?)\b",
         "Relato: mandado registrado como cumprido"),
        (r"\b(?:cumprid[oa]s?|executad[oa]s?|efetivad[oa]s?)\b.{0,100}\bmandados?\b", "Relato: execução confirmada"),
        (r"\bmandado\b.{0,140}\b(?:prisao\s+efetuada|pres[oa]|capturad[oa]|conduzid[oa]|com\s+exito)\b",
         "Relato: mandado com prisão ou condução"),
    )
    for pattern, reason in confirmed:
        if re.search(pattern, narrative):
            return result("cumprido_conducao" if taken else "cumprido", reason)
    if taken and "mandado" in classification:
        return result("cumprido_conducao", "Natureza de mandado com prisão ou condução no relato")
    if re.search(r"cumprimento\s+de\s+mandado", classification):
        return result("cumprido_conducao" if taken else "cumprido",
                      "Tipificação: cumprimento de mandado judicial, sem solução negativa")
    if re.search(r"mandado\s+(?:apenas\s+)?(?:expedid|solicitad|pendente|em\s+aberto|a\s+cumprir)|"
                 r"(?:expedid|solicitad|pendente|a\s+cumprir)\w*\s+(?:o\s+|um\s+)?mandado|"
                 r"mandado\s+(?:de\s+\w+\s+){0,4}em\s+aberto", f"{narrative} {classification}"):
        return result("pendente", "Relato: mandado expedido, em aberto ou a cumprir")
    return result("sem_confirmacao", "Mandado citado sem confirmação do cumprimento")


def operational_action(row: dict[str, str], kind: str) -> tuple[bool, str]:
    """Reconhece ações e perturbação do sossego na base geral."""
    if kind not in {"Mandados", "Visitas", "Sossego"}:
        raise ValueError("Ação operacional desconhecida")
    if kind == "Sossego":
        classification_fields = ("natureza", "tipificacao", "tipicidade",
                                 "tipo de ocorrencia", "indicador criminal")
        classification = plain(" ".join(str(value) for column, value in row.items()
                                        if value and any(term in plain(column)
                                                         for term in classification_fields)))
        if not re.search(r"\bpertur?bacao\b.{0,100}\b(?:sossego|tranquilidade|"
                         r"trabalho|descanso)\b", classification):
            return False, "Sem natureza de perturbação do sossego ou trabalho"
        solution = plain(" ".join(str(value) for column, value in row.items()
                                  if value and "solucao" in key(column)))
        if re.search(r"nao constatad|nao confirmad|cancelad|duplicad|trote|"
                     r"sem ilicitude|fato inexistente|improcedente|engano", solution):
            return False, "Ocorrência descartada pela solução"
        return True, "Natureza ou tipificação de perturbação do sossego ou trabalho"
    if kind == "Mandados":
        outcome = warrant_outcome(row)
        if not outcome:
            return False, "Sem menção a mandado"
        detail = f"{outcome['label']} · {outcome['kind']} · {outcome['reason']}"
        return outcome["status"] in WARRANT_EXECUTED, detail
    text = plain(event_text(row))
    excluded = (r"nao\s+(?:cumprid[oa]|realizad[oa]|localizad[oa]|encontrad[oa])|"
                r"sem\s+exito|cancelad[oa]|improcedente|trote|nada\s+constatado|"
                r"fato\s+nao\s+constatado")
    if re.search(excluded, text):
        return False, "Ação não realizada, sem êxito ou pendente"
    rules = (
            (r"\bvisita\s+orientativa", "Visita orientativa registrada"),
        (r"\bvisita\s+preventiva", "Visita preventiva registrada"),
        (r"\bvisita\s+comunitaria", "Visita comunitária registrada"),
        (r"\bvisita\s+tranquilizadora", "Visita tranquilizadora registrada"),
        (r"\bvisita\s+(?:de\s+)?acompanhamento",
         "Visita de acompanhamento registrada"),
    )
    for pattern, reason in rules:
        if re.search(pattern, text):
            return True, reason
    return False, "Sem confirmação textual da ação"


def mvi_class(nature: str) -> str | None:
    text = plain(nature)
    if re.search(r"tentativa|tentado|tentada|culpos|transito|intervencao policial|resistencia", text):
        return None
    if "feminicidio" in text:
        return "Feminicídio"
    if "latrocinio" in text or ("roubo" in text and "morte" in text):
        return "Latrocínio"
    if "lesao corporal" in text and "morte" in text:
        return "Lesão corporal seguida de morte"
    if re.search(r"\bhomicidio\b|\bmvi\b|morte violenta intencional", text):
        return "Homicídio doloso"
    return None


def death_confirmed(value: str) -> bool:
    return key(value) in {"s", "sim", "yes", "true", "1"}


def victim_role(value: str) -> bool:
    return not re.search(
        r"autor|suspeito|agressor|acusado|indiciado|testemunha|solicitante|comunicante",
        plain(value),
    )


def cvp_class(nature: str) -> str | None:
    text = plain(nature)
    if re.search(r"latrocinio|roubo (?:seguido de|com resultado) morte", text):
        return None
    if re.search(r"\broubo\b|\bcvp\b", text):
        return ("Tentado" if re.search(r"tentativa|tentado|tentada|forma tentada|"
                                      r"nao consumado", text) else "Consumado")
    return None


def homicide_attempt(nature: str, solution: str = "") -> bool:
    text = plain(nature)
    explicit = re.search(
        r"tentativa (?:de |do crime de )?(?:homicidio|feminicidio|assassinato)|"
        r"(?:homicidio|feminicidio) (?:doloso )?(?:tentad[ao]|na forma tentada|"
        r"em sua forma tentada)|tentou matar|atentado contra a vida",
        text,
    )
    has_homicide = re.search(r"\bhomicidio\b|\bfeminicidio\b|\bassassinato\b", text)
    has_attempt = re.search(
        r"\btentativa\b|\btentad[ao]\b|\bforma tentada\b|"
        r"\bmodalidade tentada\b|\btentou matar\b|\batentado contra a vida\b", text,
    )
    if not (explicit or (has_homicide and has_attempt)):
        return False
    discarded = re.search(
        r"(?:tentativa (?:de )?(?:homicidio|feminicidio)|"
        r"(?:homicidio|feminicidio).{0,30}tentad[ao]).{0,60}"
        r"(?:descartad[ao]|nao confirmad[ao]|nao configurad[ao]|sem indicios)|"
        r"(?:nao se trata|nao se tratava|descartada? a hipotese|"
        r"afastada? a hipotese).{0,60}(?:tentativa (?:de )?"
        r"(?:homicidio|feminicidio)|(?:homicidio|feminicidio).{0,30}tentad[ao])",
        text,
    )
    if discarded:
        return False
    return not bool(re.search(
        r"nao constatad|nao confirmad|cancelad|duplicad|trote|sem ilicitude|"
        r"nada constatado|fato inexistente|improcedente|engano", plain(solution),
    ))


def elaborated_tco(value: str) -> bool:
    status = re.sub(r"[^a-z0-9]+", " ", plain(value)).strip()
    compact = key(value)
    if not status or "naoelaborou" in compact:
        return False
    return ("elaboroutcopm" in compact or
            all(word in compact for word in ("elaborou", "tco", "pm")))


def event_date(value: object) -> date | None:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, (int, float)) and 1 <= value <= 100000:
        return date(1899, 12, 30) + timedelta(days=int(value))
    text = str(value or "").strip()
    if not text:
        return None
    if text.isdigit() and 1 <= int(text) <= 100000:
        return date(1899, 12, 30) + timedelta(days=int(text))
    text = re.sub(r"\s+às\s+", " ", text, flags=re.IGNORECASE)
    for fmt in ("%d/%m/%Y", "%d/%m/%Y %H:%M", "%d/%m/%Y %H:%M:%S",
                "%Y-%m-%d", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    return None
