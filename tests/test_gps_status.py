from datetime import UTC, datetime
from typing import Any

import pytest

from data_refresh.gps_status import (
    build_gps_status,
    parse_almanac,
    parse_constellation_table,
    safe_navcen_url,
    validate_gps_status,
)
from data_refresh.validation import DataError

# GPS week 2447, which the almanac writes as 399.
NOW = datetime(2026, 12, 3, tzinfo=UTC)


def block(prn: int, health: str = "000", week: int = 399) -> str:
    return (
        f"******** Week {week} almanac for PRN-{prn:02d} ********\r\n"
        f"ID:                         {prn:02d}\r\n"
        f"Health:                     {health}\r\n"
        "Time of Applicability(s):  589824.0000\r\n"
        f"week:                        {week}\r\n\r\n"
    )


NOTICE_PATH = "/sites/default/files/gps/nanu/2026/2026047.nnu"


def row(prn: int, nanu_type: str = "FCSTSUMM", href: str = NOTICE_PATH) -> str:
    cells = {
        "gps-con-plane": "F",
        "gps-con-slot": "1",
        "gps-svn": "70",
        "gps-prn": str(prn),
        "gps-con-clock": "RB",
        "nanu-type": nanu_type,
        "nanu-subject": f'<a href="{href}">SVN70 (PRN{prn:02d}) NOTICE</a>',
    }
    tds = "".join(f'<td class="views-field views-field-field-{k}">{v}  </td>' for k, v in cells.items())
    return f"<tr>{tds}<td>0</td></tr>"


def table(*rows: str) -> str:
    return f"<table><tr><th>PRN</th></tr>{''.join(rows)}</table>"


def build(almanac: str, html: str) -> dict[str, Any]:
    return build_gps_status(almanac, html, "2026-12-03T00:00:00.000Z")


def test_parses_health_and_week_from_the_almanac() -> None:
    assert parse_almanac(block(1) + block(8, "063")) == (399, {"G01": 0, "G08": 63})


@pytest.mark.parametrize(
    ("text", "message"),
    [
        ("<html>Page not found</html>", "Malformed|No satellites"),
        ("", "No satellites"),
        (block(1) + block(2, week=398), "mixes weeks"),
        (block(1, "bad"), "Malformed"),
    ],
)
def test_rejects_a_broken_almanac(text: str, message: str) -> None:
    with pytest.raises(DataError, match=message):
        parse_almanac(text)


def test_reads_details_and_the_notice_from_the_table() -> None:
    assert parse_constellation_table(table(row(8)))["G08"] == {
        "svn": "70",
        "plane": "F",
        "slot": "1",
        "clock": "RB",
        "nagu": {
            "id": "2026047",
            "type": "FCSTSUMM",
            "subject": "SVN70 (PRN08) NOTICE",
            "url": "https://navcen.uscg.gov/sites/default/files/gps/nanu/2026/2026047.nnu",
        },
    }


def test_fails_without_a_constellation_table() -> None:
    with pytest.raises(DataError, match="constellation table"):
        parse_constellation_table("<p>nothing</p>")


@pytest.mark.parametrize(
    "href", ["javascript:alert(1)", "http://navcen.uscg.gov/a", "https://navcen.uscg.gov.evil.example/a"]
)
def test_drops_unsafe_notice_links(href: str) -> None:
    assert safe_navcen_url(href) is None


@pytest.mark.parametrize(
    ("health", "nanu_type", "expected"),
    [
        ("000", "FCSTSUMM", "USABLE"),
        ("000", "UNUSABLE", "USABLE"),  # an outage with a stated end, which may be long past
        ("000", "UNUSUFN", "NOT USABLE"),
        ("063", "FCSTSUMM", "NOT USABLE"),
    ],
)
def test_status_comes_from_the_almanac_and_open_ended_notices(
    health: str, nanu_type: str, expected: str
) -> None:
    sat = build(block(8, health), table(row(8, nanu_type)))["satellites"]["G08"]
    assert (sat["svid"], sat["status"]) == ("G08", expected)


def test_keeps_an_almanac_satellite_that_the_table_lacks_and_warns() -> None:
    data = build(block(8) + block(9), table(row(8)))
    assert data["satellites"]["G09"] == {"svid": "G09", "status": "USABLE", "nagu": None}
    assert validate_gps_status(data, now=NOW).warnings == ["Not in the constellation table: G09"]


@pytest.mark.parametrize("week", [397, 398, 399, 400])
def test_accepts_a_current_almanac(week: int) -> None:
    assert validate_gps_status(build(block(8, week=week), table(row(8))), now=NOW).count == 1


@pytest.mark.parametrize("week", [396, 401, 100])
def test_rejects_an_old_or_future_almanac(week: int) -> None:
    with pytest.raises(DataError, match="not current"):
        validate_gps_status(build(block(8, week=week), table(row(8))), now=NOW)


def test_enforces_the_minimum_count() -> None:
    with pytest.raises(DataError, match="expected at least 24"):
        validate_gps_status(build(block(8), table(row(8))), minimum=24, now=NOW)
