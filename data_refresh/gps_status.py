"""Fetches GPS per-satellite health and details from the U.S. Coast Guard Navigation Center.

Health comes from the current YUMA almanac. The constellation table adds each satellite's number,
orbital slot, clock and latest notice (NANU). That notice is often about an outage that has already
ended, so apart from "unusable until further notice" it doesn't change the status.
"""

import re
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urljoin, urlsplit

import httpx
from bs4 import BeautifulSoup, Tag

from .validation import DataError, Validated, check_count

ALMANAC_URL = "https://navcen.uscg.gov/sites/default/files/gps/almanac/current_yuma.alm"
TABLE_URL = "https://navcen.uscg.gov/gps-constellation"
USER_AGENT = "globe-visualization data refresh (GNSS viewer)"

# A notice of this type holds until another one lifts it.
_UNUSABLE_UNTIL_FURTHER_NOTICE = "UNUSUFN"
_SAT_NAME = re.compile(r"G\d{2}")
_GPS_EPOCH = datetime(1980, 1, 6, tzinfo=UTC)
# The almanac gives its week modulo 1024. It may be for next week, or a little behind.
_WEEK_ROLLOVER = 1024
_MAX_WEEKS_AHEAD = 1
_MAX_WEEKS_BEHIND = 2


def parse_almanac(text: str) -> tuple[int, dict[str, int]]:
    """Returns the almanac's week and the health word of each satellite, keyed like "G08"."""
    health: dict[str, int] = {}
    weeks: set[int] = set()
    for block in re.split(r"^\*{4,}.*$", text, flags=re.MULTILINE):
        if not block.strip():
            continue
        fields = dict(re.findall(r"^([A-Za-z][^:\r\n]*):[ \t]*(\S+)", block, flags=re.MULTILINE))
        try:
            name = f"G{int(fields['ID']):02d}"
            health[name] = int(fields["Health"])
            weeks.add(int(fields["week"]))
        except (KeyError, ValueError) as err:
            raise DataError(f"Malformed almanac block ({err})") from err
    if not health:
        raise DataError("No satellites parsed from the GPS almanac")
    if len(weeks) != 1:
        raise DataError(f"Almanac mixes weeks {sorted(weeks)}")
    return weeks.pop(), health


def safe_navcen_url(href: str) -> str | None:
    """Notice links come from scraped HTML and end up as link targets in the page, so only https
    links on the Navigation Center site are kept."""
    try:
        url = urljoin(TABLE_URL, href)
        parts = urlsplit(url)
        host = parts.hostname or ""
    except ValueError:
        return None
    on_navcen = host == "navcen.uscg.gov" or host.endswith(".navcen.uscg.gov")
    return url if parts.scheme == "https" and on_navcen else None


def _cell(row: Tag, field: str) -> Tag | None:
    return row.select_one(f"td.views-field-field-{field}")


def _text(row: Tag, field: str) -> str:
    cell = _cell(row, field)
    return re.sub(r"\s+", " ", cell.get_text(" ")).strip() if cell else ""


def _notice(row: Tag) -> dict[str, str | None] | None:
    cell = _cell(row, "nanu-subject")
    link = cell.find("a", href=True) if cell else None
    if not isinstance(link, Tag):
        return None
    href = str(link["href"])
    number = re.search(r"(\d{7})\.nnu$", href)
    if not number:
        return None
    return {
        "id": number.group(1),
        "type": _text(row, "nanu-type") or None,
        "subject": re.sub(r"\s+", " ", link.get_text(" ")).strip() or None,
        "url": safe_navcen_url(href),
    }


def parse_constellation_table(html: str) -> dict[str, dict[str, Any]]:
    soup = BeautifulSoup(html, "html.parser")
    satellites: dict[str, dict[str, Any]] = {}
    for row in soup.find_all("tr"):
        prn = _text(row, "gps-prn")
        if not prn.isdigit():
            continue
        satellites[f"G{int(prn):02d}"] = {
            "svn": _text(row, "gps-svn"),
            "plane": _text(row, "gps-con-plane"),
            "slot": _text(row, "gps-con-slot"),
            "clock": _text(row, "gps-con-clock"),
            "nagu": _notice(row),
        }
    if not satellites:
        raise DataError("No satellites parsed from the GPS constellation table")
    return satellites


def build_gps_status(almanac: str, html: str, fetched_at: str) -> dict[str, Any]:
    """Combines both sources into the same shape as the Galileo status file. The satellites are
    those in the almanac."""
    week, health = parse_almanac(almanac)
    table = parse_constellation_table(html)
    satellites: dict[str, dict[str, Any]] = {}
    for name, word in sorted(health.items()):
        details = table.get(name, {})
        notice = details.get("nagu")
        unusable = word != 0 or (notice or {}).get("type") == _UNUSABLE_UNTIL_FURTHER_NOTICE
        satellites[name] = {
            "svid": name,
            **details,
            "status": "NOT USABLE" if unusable else "USABLE",
            "nagu": notice,
        }
    return {"source": TABLE_URL, "fetchedAt": fetched_at, "almanacWeek": week, "satellites": satellites}


def _get(url: str) -> str:
    res = httpx.get(url, headers={"user-agent": USER_AGENT}, follow_redirects=True, timeout=30)
    if not res.is_success:
        raise DataError(f"Navigation Center responded {res.status_code}")
    return res.text


def fetch_gps_status() -> dict[str, Any]:
    almanac, html = _get(ALMANAC_URL), _get(TABLE_URL)
    fetched_at = datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    return build_gps_status(almanac, html, fetched_at)


def validate_gps_status(
    data: dict[str, Any],
    *,
    minimum: int = 0,
    previous: int = 0,
    accept_drop: bool = False,
    now: datetime | None = None,
) -> Validated:
    now = now or datetime.now(UTC)
    satellites: dict[str, dict[str, Any]] = data.get("satellites") or {}
    for name in satellites:
        if not _SAT_NAME.fullmatch(name):
            raise DataError(f'Unexpected satellite name "{name}"')
    check_count(len(satellites), minimum=minimum, previous=previous, accept_drop=accept_drop)

    week = data.get("almanacWeek")
    if not isinstance(week, int):
        raise DataError("Missing almanac week")
    behind = ((now - _GPS_EPOCH).days // 7 - week) % _WEEK_ROLLOVER
    if _MAX_WEEKS_BEHIND < behind < _WEEK_ROLLOVER - _MAX_WEEKS_AHEAD:
        raise DataError(f"Almanac week {week} is not current")

    warnings: list[str] = []
    missing = [name for name, sat in satellites.items() if not sat.get("svn")]
    if missing:
        warnings.append(f"Not in the constellation table: {', '.join(missing)}")
    return Validated(len(satellites), warnings)
