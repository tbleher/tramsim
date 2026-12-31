"""Settings: which lines are built, where the data comes from, sizes, coordinates."""
import time
from pathlib import Path

from pyproj import Transformer

ROOT = Path(__file__).resolve().parent.parent.parent
RAW, OUT = ROOT / "raw", ROOT / "web/public/data"
BAYERN = "https://download1.bayernwolke.de/a"
GTFS_URL = "https://www.mvg.de/static/gtfs/google_transit.zip"
REGIONAL_URL = "https://www.mvv-muenchen.de/fileadmin/mediapool/developer/opendata/mvv_shape_gtfs.zip"      # the one with the ways of the lines
OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter"]      # the next one is asked where one fails
UA = {"User-Agent": "tram-data-builder/1.0"}

CITY = "47.95,11.31,48.30,11.80"       # south, west, north, east
REGION = "47.95,11.00,48.50,11.80"     # the same with the towns that only buses reach, for shops and traffic lights
CHUNK = 250          # chunk edge length in m
GRID = 2.5           # terrain grid spacing in m
Q = 64               # position units per metre in chunk files (int16)
DAY_LINES = "12 14 16 17 18 19 20 21 23 25 27 28 29".split()
NIGHT_LINES = "N17 N19 N20 N27".split()
# see "bus lanes" below
BUS_LINES = ("50 51 52 53 54 55 56 57 59 60 62 63 64 100 101 130 132 133 134 135 136 139 140 141 142 143 144 145 "
             "149 150 151 153 154 155 157 158 159 160 161 162 163 164 165 166 167 168 169 170 171 172 173 174 175 176 177 "
             "178 180 181 182 183 185 186 187 188 189 190 191 192 193 194 195 196 197 198 199 X36 X80 O7 "
             "N40 N41 N43 N44 N45 N71 N72 N74 N75 N76 N77 N78 N79 N80 N81").split()
# Regional buses, which only the timetable of the transport association (MVV) knows. Keep them last.
REGIONAL_LINES = ("211 212 217 220 231 232 233 258 259 260 261 264 265 266 267 268 269 270 271 294 295 701 704 710 711 719 720 721 722 724 725 726 744 "
                  "830 851 853 854 855 856 857 858 859 860 862 906 962 967 X200 X201 X204 X205 X206 X208 X732 X850 N272").split()
# 12 m buses run on the lines that come every 20 minutes at best; those that come every 10 minutes at busy times have 18 m buses.
# Lines 135 and 158 have very small buses with 12 seats, 8 m long.
SOLO = {*"134 136 140 144 149 157 159 165 167 170 171 174 176 178 182 186 187 188 189 190 191 194 196 198 199 X80 O7".split(), *(l for l in BUS_LINES if l.startswith("N")),
        *(l for l in REGIONAL_LINES if l not in {"212", "220", "231", "233", "264", "266", "719", "720", "722", "726", "830", "X200"})}
MINI = {"135", "158"}
# The most used course is the whole route, except where building sites, Sundays or shorter trips would cut it short.
ENDS = {"14": {"Pasing", "Gondrellplatz"}, "143": {"Freiham, Möbel Höffner", "Olympia-Einkaufszentrum"}, "16": {"Romanplatz", "St. Emmeram"}, "55": {"Ostbahnhof", "Putzbrunn, M.-Haslbeck-Straße"},
        "160": {"Karlsfeld, Gymnasium", "Maria-Eich-Straße"}, "163": {"Allach Bf. Ost", "Dessauerstraße"}, "172": {"Dachau Bf.", "Am Hart"},
        "178": {"Freimanner Hölzl", "Petuelring"}, "180": {"Kieferngarten", "Berduxstraße"}, "182": {"Wallnerstraße", "Neufreimann"},
        "194": {"Riem", "Nauestraße"}, "195": {"Neuperlach Süd", "Michaelibad"}, "199": {"Berg am Laim", "Neubiberg, Campeon West"},
        "211": {"Neuperlach Süd", "Putzbrunn, Hohenbrunner Straße"}, "212": {"Neuperlach Süd", "Grasbrunn, Lehnerstraße"}, "220": {"Giesing", "Brunnthal, Zusestraße"},
        "N40": {"Kieferngarten", "Klinikum Großhadern"}, "N41": {"Feldmoching", "Fürstenried West"}, "N45": {"Münchner Freiheit", "Waldperlach (Süd)"},
        "N80": {"Pasing"}}
# Lines that split: other courses between these ends are rides of their own.
BRANCHES = {"20": [{"Karlsplatz (Stachus)", "Hochschule München"}], "25": [{"Großhesseloher Brücke", "Max-Weber-Platz"}], "29": [{"Pasing", "Moosach"}],
            "55": [{"Ostbahnhof", "Waldperlach (Süd)"}, {"Ostbahnhof", "Putzbrunn, M.-Haslbeck-Straße"}], "101": [{"Bruno-Walter-Ring", "Arabellapark"}],
            "141": [{"Dülferstraße", "Am Hart"}], "143": [{"Hörweg", "Olympia-Einkaufszentrum"}, {"Freiham Bf. (Süd)", "Olympia-Einkaufszentrum"}],
            "160": [{"Blutenburg", "Waldfriedhof"}, {"Pasing", "Gräfelfing, Finkenstraße"}], "162": [{"Amalienburgstraße", "Überlinger Weg"}],
            "163": [{"Dessauerstraße", "Krautheimstraße"}], "164": [{"Allach"}, {"Pasinger Heuweg", "Westfriedhof"}], "172": [{"Dachau Bf.", "Am Hart"}],
            "175": [{"Ludwigsfeld (Campingplatz)", "Olympia-Einkaufszentrum"}], "180": [{"Kieferngarten", "Am Hart"}], "191": [{"Zamilapark", "Ostbahnhof Friedenstraße"}],
            "195": [{"Michaelibad", "Am Hochacker"}], "711": [{"Karlsfeld (S) Ost", "Karlsfeld Bahnhof (West)"}],
            "853": [{"Germering-Unterpfaffenhofen", "Puchheim Bf, Bgm.-Ertl-Straße"}], "233": [{"Studentenstadt", "Unterföhring"}],
            "704": [{"Aichach, Bahnhof", "Altomünster"}], "721": [{"Dachau Bf.", "Stockach, Abzw. Oberumbach"}],
            "220": [{"Giesing", "Winning, Riegerweg/Altersheim"}], "258": [{"Lochham, Starnberger Str.", "Gräfelfing"}],
            "967": [{"Planegg", "Krailling, Muggenthalerstraße"}, {"Planegg", "Krailling, Altenh. Maria Eich"}]}
VARIANTS = {"X732"}     # lines on which every course that leaves out stops is a ride of its own, not only one with 20 trips a day
SWAPPED = [("de:09162:226:31:71", "de:09162:227:32:72")]     # Kemnatenstraße and Hirschgartenallee northbound: MVG has each at the other's place
TRACK_STEP = 2.5     # spacing of track points in m
RUNOUT = 150         # track kept beyond the first and last stop in m
TO_UTM = Transformer.from_crs(4326, 25832, always_xy=True)
TO_GEO = Transformer.from_crs(25832, 4326, always_xy=True)


def log(*a):
    print(f"[{time.perf_counter() - T0:5.1f}s]", *a, flush=True)


T0 = time.perf_counter()
