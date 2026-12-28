"""Importação transacional e consultas por fonte em um DuckDB local.

A implementação fica dividida por área em módulos ``store_*``; este módulo
monta a classe pública ``Store``.
"""

import threading
from pathlib import Path

from gtb.db.neac_upgrade import upgrade_neac
from gtb.db.store_ai import StoreAiMixin
from gtb.db.store_analysis import StoreAnalysisMixin
from gtb.db.store_common import (  # noqa: F401 - reexportados para compatibilidade
    ADAPTER_VERSION,
    CAD_ADAPTER_VERSION,
    MAX_UPLOAD_BYTES,
    indicator_evidence,
    source_adapter_version,
)
from gtb.db.store_homicides import StoreHomicideMixin
from gtb.db.store_iml import StoreImlMixin
from gtb.db.store_imports import StoreImportMixin
from gtb.db.store_links import StoreLinksMixin
from gtb.db.store_planning import StorePlanningMixin
from gtb.db.store_records import StoreRecordsMixin
from gtb.db.store_reviews import StoreReviewMixin
from gtb.db.store_schema import StoreSchemaMixin
from gtb.db.store_seized import StoreSeizedMixin


class Store(StoreSchemaMixin, StoreReviewMixin, StoreImportMixin, StoreAnalysisMixin,
            StoreRecordsMixin, StorePlanningMixin, StoreAiMixin, StoreImlMixin, StoreSeizedMixin,
            StoreLinksMixin, StoreHomicideMixin):
    def __init__(self, path: Path):
        self.path = path
        self.lock = threading.RLock()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as db:
            self._schema(db)
            self._planning_schema(db)
            self._ai_schema(db)
            self._iml_schema(db)
            self._mvi_review_schema(db)
            self._homicide_schema(db)
        self._upgrade_occurrences()
        self._upgrade_cad()
        self._restore_lost_mvi_reviews()
        upgrade_neac(self)
        self._compress_legacy_xls()
        self._reduce_existing_mvi_cad()
        self._exclude_drug_support_rows()
