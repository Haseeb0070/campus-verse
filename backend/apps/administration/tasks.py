import logging

from celery import shared_task

from . import sources

log = logging.getLogger(__name__)


@shared_task
def run_due_sources() -> int:
    """Celery beat runs this every 15 minutes; each source runs on its own schedule. One source
    failing (an unexpected error, a change that can't be applied) is recorded on that source and
    never stops the others."""
    ran = 0
    for source in sources.due_sources():
        try:
            sources.run_source(source)
        except Exception as err:
            log.exception("Sync source %s failed", source.pk)
            messages = getattr(err, "messages", None)
            sources.record_failure(
                source, messages[0] if messages else f"The sync failed ({type(err).__name__})."
            )
        ran += 1
    return ran
