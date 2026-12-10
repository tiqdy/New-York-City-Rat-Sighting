"""
Data cleaning for NYC Rat Sightings (GIS project).

How to use:
1. Put this file in the same folder as Rat_Sightings.csv
2. Install pandas (once):   pip install pandas
3. Run:                     python clean_rat_data.py

Output (in the output/ folder):
- rat_clean.csv               -> cleaned data, for QGIS / kepler.gl
- rat_points.geojson          -> sighting points, ready for a web map (Leaflet)
- summary_yearly.csv          -> number of reports per year
- summary_monthly.csv         -> number of reports per year-month (time series)
- summary_seasonal.csv        -> average reports per calendar month (seasonal pattern)
- summary_borough_yearly.csv  -> number of reports per borough per year
- summary_location_type.csv   -> most common location types
"""

import json
from pathlib import Path

import pandas as pd

# Settings
FOLDER = Path(__file__).resolve().parent
INPUT_FILE = FOLDER / "Rat_Sightings.csv"
OUTPUT_DIR = FOLDER / "output"

# Rough bounding box of NYC, used to drop invalid coordinates
LAT_MIN, LAT_MAX = 40.47, 40.93
LON_MIN, LON_MAX = -74.27, -73.68

COLUMNS_TO_KEEP = {
    "Unique Key": "id",
    "Created Date": "created_date",
    "Location Type": "location_type",
    "Incident Zip": "zip",
    "Borough": "borough",
    "Latitude": "lat",
    "Longitude": "lon",
}

MONTH_NAMES = {
    1: "Jan", 2: "Feb", 3: "Mar", 4: "Apr", 5: "May", 6: "Jun",
    7: "Jul", 8: "Aug", 9: "Sep", 10: "Oct", 11: "Nov", 12: "Dec",
}


def get_season(month: int) -> str:
    """Season in New York (Northern Hemisphere)."""
    if month in (12, 1, 2):
        return "Winter"
    if month in (3, 4, 5):
        return "Spring"
    if month in (6, 7, 8):
        return "Summer"
    return "Fall"


def main() -> None:
    OUTPUT_DIR.mkdir(exist_ok=True)

    # 1. Read the data, keeping only the columns we need
    print(f"Reading {INPUT_FILE.name} ...")
    df = pd.read_csv(INPUT_FILE, usecols=list(COLUMNS_TO_KEEP), low_memory=False)
    df = df.rename(columns=COLUMNS_TO_KEEP)
    initial_rows = len(df)
    print(f"  Initial rows: {initial_rows:,}")

    # 2. Parse dates
    df["created_date"] = pd.to_datetime(
        df["created_date"], format="%m/%d/%Y %I:%M:%S %p", errors="coerce"
    )

    # 3. Drop rows without a date or coordinates, or with coordinates outside NYC
    df = df.dropna(subset=["created_date", "lat", "lon"])
    df = df[df["lat"].between(LAT_MIN, LAT_MAX) & df["lon"].between(LON_MIN, LON_MAX)]

    # 4. Tidy up text columns
    df["borough"] = df["borough"].str.title().replace({"Unspecified": None})
    df = df.dropna(subset=["borough"])
    df["location_type"] = df["location_type"].fillna("Unknown")
    df["zip"] = pd.to_numeric(df["zip"], errors="coerce").astype("Int64").astype(str)
    df["zip"] = df["zip"].replace({"<NA>": ""})

    # 5. Add time columns for the spatio-temporal analysis
    df["year"] = df["created_date"].dt.year
    df["month"] = df["created_date"].dt.month
    df["month_name"] = df["month"].map(MONTH_NAMES)
    df["year_month"] = df["created_date"].dt.strftime("%Y-%m")
    df["season"] = df["month"].map(get_season)
    df["date"] = df["created_date"].dt.strftime("%Y-%m-%d")

    df = df.drop_duplicates(subset="id").sort_values("created_date")
    print(f"  Clean rows: {len(df):,} (removed {initial_rows - len(df):,})")

    # Check whether the last year has all 12 months
    last_year = df["year"].max()
    last_month = df.loc[df["year"] == last_year, "month"].max()
    last_full_year = last_year if last_month == 12 else last_year - 1
    if last_month < 12:
        print(
            f"  Note: {last_year} data only runs until month {last_month}, "
            f"so don't compare it directly with other years."
        )

    # 6. Save the cleaned data
    output_columns = [
        "id", "date", "year", "month", "month_name", "year_month", "season",
        "borough", "zip", "location_type", "lat", "lon",
    ]
    df[output_columns].to_csv(OUTPUT_DIR / "rat_clean.csv", index=False)

    # 7. Save point GeoJSON for the web map
    features = [
        {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [round(r.lon, 6), round(r.lat, 6)]},
            "properties": {
                "date": r.date,
                "year": int(r.year),
                "month": int(r.month),
                "borough": r.borough,
                "location_type": r.location_type,
            },
        }
        for r in df.itertuples(index=False)
    ]
    with open(OUTPUT_DIR / "rat_points.geojson", "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "features": features}, f)

    # 8. Summary tables for the dashboard charts
    summary_yearly = df.groupby("year").size().reset_index(name="report_count")
    summary_yearly["is_full_year"] = summary_yearly["year"] <= last_full_year
    summary_yearly.to_csv(OUTPUT_DIR / "summary_yearly.csv", index=False)

    (
        df.groupby("year_month").size().reset_index(name="report_count")
        .to_csv(OUTPUT_DIR / "summary_monthly.csv", index=False)
    )

    # Seasonal pattern: average per calendar month, using full years only
    full_years = df[df["year"] <= last_full_year]
    n_years = full_years["year"].nunique()
    summary_seasonal = (
        full_years.groupby(["month", "month_name", "season"]).size().reset_index(name="total")
    )
    summary_seasonal["avg_per_year"] = (summary_seasonal["total"] / n_years).round(1)
    summary_seasonal.to_csv(OUTPUT_DIR / "summary_seasonal.csv", index=False)

    (
        df.pivot_table(index="year", columns="borough", values="id", aggfunc="count", fill_value=0)
        .reset_index()
        .to_csv(OUTPUT_DIR / "summary_borough_yearly.csv", index=False)
    )

    (
        df["location_type"].value_counts().reset_index()
        .rename(columns={"count": "report_count"})
        .to_csv(OUTPUT_DIR / "summary_location_type.csv", index=False)
    )

    # 9. Print a short summary
    print("\nReports per year:")
    print(summary_yearly.to_string(index=False))
    print("\nReports per borough:")
    print(df["borough"].value_counts().to_string())
    print(f"\nDone! All files are in: {OUTPUT_DIR}")


if __name__ == "__main__":
    main()