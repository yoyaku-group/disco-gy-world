"""The counts and the choice of records of "Browse through time"."""

from packages.pipeline import time_extract, time_map


def row(release, master, year, genres, styles, title, videos="", main="0"):
    cells = [release, master, main, year, "UK", genres, styles, "Vinyl", "", "Artist", title, "Label", "X1", videos]
    return "\t".join(map(str, cells)) + "\n"


def built(tmp_path, *rows):
    (tmp_path / "r.tsv").write_text("".join(rows), encoding="utf-8")
    counts, best, dated = {}, {}, 0
    for part in range(time_map.SLICES):
        some, records, works = time_map.read((str(tmp_path), part))
        dated += works
        for key, n in some.items():
            counts[key] = counts.get(key, 0) + n
        for key, found in records.items():
            best.setdefault(key, []).extend(found)
    return counts, best, dated


def test_a_record_pressed_twice_counts_once_in_its_first_year(tmp_path):
    counts, best, dated = built(
        tmp_path,
        row(10, 7, 1995, "Electronic", "Acid House", "Again"),
        row(11, 7, 1988, "Electronic", "Acid House", "First", "vid~200~Artist - First (Dub)", main="1"),
    )
    assert dated == 1
    assert counts["acidhouse", 1988] == 1
    assert ("acidhouse", 1995) not in counts
    [record] = best["acidhouse", 1988]
    assert record[:7] == [11, "Artist", "First", "Label", "UK", 2, [["vid", "First (Dub)"]]]


def test_a_record_without_a_year_is_not_shown(tmp_path):
    assert built(tmp_path, row(10, 0, 0, "Electronic", "Acid House", "When"))[0] == {}


def test_hardcore_punk_is_not_hardcore_techno(tmp_path):
    counts, _, _ = built(tmp_path, row(10, 0, 1988, "Rock", "Hardcore|Punk", "Loud"))
    assert counts == {("all-rock", 1988): 1, ("rock-punk", 1988): 1}


def test_what_can_be_heard_stands_first(tmp_path):
    _, best, _ = built(
        tmp_path,
        *[row(20 + i, 9, 1988, "Electronic", "Acid House", "Silent") for i in range(9)],
        row(40, 0, 1988, "Electronic", "Acid House", "Heard", "vid~200~Heard"),
    )
    assert [r[2] for r in sorted(best["acidhouse", 1988], key=time_map.order)] == ["Heard", "Silent"]


def test_a_release_of_the_monthly_file_becomes_one_line():
    block = (
        b'<release id="6" status="Accepted"><artists><artist><id>1</id><name>A &amp; B (2)</name></artist></artists>'
        b'<title>Two\n Words</title><labels><label name="Svek (3)" catno="SK025" id="5"/></labels><formats>'
        b'<format name="Vinyl" qty="1" text=""><descriptions><description>12"</description></descriptions></format>'
        b"</formats><genres><genre>Electronic</genre></genres><styles><style>Techno</style><style>Tech House</style></styles>"
        b"<country>Sweden</country><released>1998-05-00</released>"
        b'<master_id is_main_release="true">713737</master_id><videos>'
        b'<video src="https://www.youtube.com/watch?v=Blgk9KCLkKk" duration="311" embed="true"><title>A ~ B | C</title>'
    )
    assert time_extract.line(block).split("\t") == [
        "6", "713737", "1", "1998", "Sweden", "Electronic", "Techno|Tech House", "Vinyl", '12"', "A & B",
        "Two Words", "Svek", "SK025", "Blgk9KCLkKk~311~A - B / C",
    ]


def test_the_line_of_the_years_ends_this_year():
    from datetime import date

    from packages.pipeline import time_map

    assert time_map.LAST == date.today().year
