#!/usr/bin/env python3
"""Build data/metrics.js from the Birmingham City Observatory open data API.

No packages needed, just Python 3.9 or later:

    python3 scripts/build_data.py

The page reads this one file, so it loads fast and still works if the
Observatory is offline. GitHub runs this script every week (see
.github/workflows/refresh-data.yml). If a dataset disappears or changes shape,
that metric keeps its previous figures and a warning is printed.
"""
import csv
import datetime as dt
import io
import json
import re
import statistics
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

BASE = "https://cityobservatory.birmingham.gov.uk/api/explore/v2.1/catalog/datasets"
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "metrics.js"
BHAM = "E08000025"
LA = {"E08000025": "Birmingham", "E08000026": "Coventry", "E08000027": "Dudley", "E08000028": "Sandwell",
      "E08000029": "Solihull", "E08000030": "Walsall", "E08000031": "Wolverhampton"}
N_LSOA_ENGLAND = 33755

MEAN = {"B": "Birmingham", "W": "WMCA average", "E": "England average"}
MEAN_NOTE = ("The WMCA and England figures are simple averages of council figures, as published by the "
             "Observatory. They are not population-weighted totals.")


# ---------------------------------------------------------------- fetching

def fetch(dataset, kind="json", **params):
    url = f"{BASE}/{dataset}/exports/{kind}?" + urllib.parse.urlencode(params)
    for attempt in range(8):
        try:
            with urllib.request.urlopen(url, timeout=300) as r:
                body = r.read()
            return json.loads(body) if kind == "json" else body.decode("utf-8-sig")
        except urllib.error.HTTPError as e:
            if e.code < 500 and e.code != 429:
                raise RuntimeError(f"{dataset}: {e.read().decode()[:200]}") from e
            time.sleep(2 ** attempt / 2)
        except (OSError, ValueError):
            time.sleep(2 ** attempt / 2)
    raise RuntimeError(f"{dataset}: no response")


def sig(v, dp):
    if v is None:
        return None
    v = round(float(v), dp)
    return int(v) if v == int(v) else v


# ------------------------------------------------------------- the catalogue
# good: "high" or "low" says which direction is better; None means neither.
# Each level names its source. ("I", dataset) and ("F", dataset) are the two
# table layouts the Observatory uses; derived levels are filled in further down.

def m(id, theme, name, short, unit, dp, good, desc, **levels):
    return dict(id=id, theme=theme, name=name, short=short, unit=unit, dp=dp, good=good, desc=desc, src=levels)


I, F, WB = (lambda d: ("I", d)), (lambda d, **k: ("F", d, k)), (lambda c, mult=1: ("WB", c, mult))

METRICS = [
    # Money
    m("fuel", "Money", "Households in fuel poverty", "Fuel poverty", "%", 1, "low",
      "Modelled share of households that live in a home rated D or below for energy efficiency and would fall below the poverty line after paying for housing and energy.",
      la=I("percentage-households-in-fuel-poverty-wmca"), ward=I("percentage-households-in-fuel-poverty-birmingham-wards"), msoa=I("percentage-households-in-fuel-poverty-wmca-msoa-2021")),
    m("childpov", "Money", "Children in absolute low income families", "Child poverty", "%", 1, "low",
      "Share of children aged 0 to 15 living in families in absolute low income, before housing costs.",
      la=I("percentage-of-children-in-absolute-low-income-families-aged-0-15-wmca"), ward=I("percentage-of-children-in-absolute-low-income-families-aged-0-15-birmingham-wards")),
    m("incdep", "Money", "People in income deprivation", "Income deprivation", "%", 1, "low",
      "Share of people who rely on means-tested benefits, in or out of work. This is the income domain score from the Index of Multiple Deprivation.",
      la=I("imd-income-deprivation-score-percentage-wmca"), msoa=I("imd-income-deprivation-score-wmca-msoa-2021")),
    m("ucwork", "Money", "Universal Credit claimants in work", "UC claimants in work", "%", 1, None,
      "Share of Universal Credit claimants who are employed or self-employed. It is a share of claimants, not of all residents.",
      la=I("percentage-universal-credit-claimants-in-employment-wmca"), ward=I("percentage-universal-credit-claimants-in-employment-birmingham-wards")),
    m("hb", "Money", "Households receiving Housing Benefit", "Housing Benefit", "%", 1, None,
      "Share of all households that receive Housing Benefit.",
      la=I("percentage-households-in-receipt-of-housing-benefits-wmca")),
    m("pay", "Money", "Median pay of full-time employees", "Full-time pay", "£", 0, "high",
      "Median gross annual pay of full-time employees who live in the area, wherever they work.",
      la=I("median-gross-annual-pay-of-ft-employees-resident-wmca")),
    # Work and business
    m("emp", "Work", "Employment rate", "Employment", "%", 1, "high",
      "Share of people aged 16 to 64 who are in work.",
      la=I("employment-rate-aged-16-64-wmca")),
    m("unemp", "Work", "Unemployment rate", "Unemployment", "%", 1, "low",
      "People aged 16 and over who are out of work and looking for it, as a share of everyone working or looking for work.",
      la=I("unemployment-rate-aged-16-wmca")),
    m("inact", "Work", "Economic inactivity", "Inactivity (work)", "%", 1, None,
      "Share of people aged 16 to 64 who are neither in work nor looking for it. This includes students, carers, retired people and people who are unwell.",
      la=I("percentage-who-are-economically-inactive-aged-16-64-wmca")),
    m("workless", "Work", "Workless households", "Workless households", "%", 1, "low",
      "Share of households, with at least one person aged 16 to 64, where nobody is in work.",
      la=I("workless-households-percentage-of-all-households-wmca")),
    m("claim", "Work", "Claimant rate", "Claimant rate", "%", 1, "low",
      "People claiming unemployment-related benefits as a share of residents aged 16 to 64. Worked out here from the claimant count and 2024 population estimates.",
      ward=("claimants",)),
    m("gva", "Work", "Value added per hour worked", "Productivity", "£", 2, "high",
      "Gross value added for each hour worked: a measure of productivity, in current prices.",
      la=I("current-price-smoothed-gva-per-hour-worked-ps-wmca")),
    m("births", "Work", "New businesses", "New businesses", "per 10,000 adults", 1, "high",
      "Businesses started in the year for every 10,000 residents aged 16 and over.",
      la=I("rate-of-births-of-new-enterprises-per-10000-population-aged-16-wmca")),
    m("surv3", "Work", "Businesses that survive three years", "3-year survival", "%", 1, "high",
      "Share of new businesses still trading three years after they started, by the year they started.",
      la=I("new-enterprises-3-year-survival-rate-wmca")),
    # Homes
    m("price", "Homes", "Median house price", "House price", "£", 0, None,
      "Middle price of all homes sold over four consecutive quarters.",
      la=I("median-house-price-wmca"), msoa=I("median-house-price-wmca-msoa-2021")),
    m("afford", "Homes", "House price to earnings ratio", "Price to earnings", "times pay", 2, "low",
      "Median house price divided by the median full-time pay of people who live in the area. Higher means less affordable.",
      la=I("median-housing-affordability-ratio-residence-based-wmca")),
    m("crowd", "Homes", "Overcrowded households", "Overcrowding", "%", 1, "low",
      "Share of households with at least one room fewer than they need, from the Census.",
      la=I("overcrowded-households-percentage-wmca"), ward=I("overcrowded-households-percentage-birmingham-wards")),
    m("ta", "Homes", "Families in temporary accommodation", "Temporary accommodation", "per 10,000 people", 1, "low",
      "Households with children living in temporary accommodation at the end of the quarter, for every 10,000 residents. Worked out here using 2025 population estimates.",
      la=("ta",)),
    m("rough", "Homes", "People sleeping rough over the month", "Rough sleeping", "per 100,000 people", 1, "low",
      "Estimated number of people sleeping rough at any point in the month, for every 100,000 residents.",
      la=I("estimated-rate-of-people-sleeping-rough-over-the-month-per-100000-wmca")),
    m("newhomes", "Homes", "Net additional homes", "New homes", "per 1,000 homes", 1, "high",
      "Homes added in the year, less those lost, for every 1,000 existing homes.",
      la=I("net-additions-per-1000-dwellings-wmca")),
    m("own", "Homes", "Home ownership", "Home ownership", "%", 1, None,
      "Share of households that own their home, outright or with a mortgage or loan, from the 2021 Census.",
      ward=("census", "tenure", "Owned")),
    m("private", "Homes", "Private renting", "Private renting", "%", 1, None,
      "Share of households renting from a private landlord or letting agency, from the 2021 Census.",
      ward=("census", "tenure", "Private rented")),
    m("social", "Homes", "Social renting", "Social renting", "%", 1, None,
      "Share of households renting from the council or a housing association, from the 2021 Census.",
      ward=("census", "tenure", "Social rented")),
    m("epc", "Homes", "Homes rated A to C for energy", "Efficient homes", "%", 1, "high",
      "Share of homes with an Energy Performance Certificate that are rated A, B or C. Homes without a certificate are not counted.",
      ward=("epc", "c"), lsoa=("epc", "c")),
    m("old", "Homes", "Homes built before 1930", "Pre-1930 homes", "%", 1, None,
      "Share of homes with an Energy Performance Certificate that were built before 1930. Homes without a certificate are not counted.",
      ward=("epc", "old"), lsoa=("epc", "old")),
    m("floor", "Homes", "Typical home size", "Home size", "m²", 0, None,
      "Median floor area of homes with an Energy Performance Certificate.",
      ward=("epc", "floor"), lsoa=("epc", "floor")),
    # Health
    m("lef", "Health", "Life expectancy, females", "Female life expectancy", "years", 1, "high",
      "Average number of years a baby girl would live if today's death rates stayed the same throughout her life. Ward and council figures come from different sources.",
      la=I("life-expectancy-at-birth-female-wmca"), ward=WB("ldb04")),
    m("lem", "Health", "Life expectancy, males", "Male life expectancy", "years", 1, "high",
      "Average number of years a baby boy would live if today's death rates stayed the same throughout his life. Ward and council figures come from different sources.",
      la=I("life-expectancy-at-birth-male-wmca"), ward=WB("ldb03")),
    m("hlef", "Health", "Healthy life expectancy, females", "Healthy years, females", "years", 1, "high",
      "Average number of years a baby girl could expect to live in good health.",
      la=I("healthy-life-expectancy-at-birth-female-wmca")),
    m("hlem", "Health", "Healthy life expectancy, males", "Healthy years, males", "years", 1, "high",
      "Average number of years a baby boy could expect to live in good health.",
      la=I("healthy-life-expectancy-at-birth-male-wmca")),
    m("infant", "Health", "Infant mortality", "Infant mortality", "per 1,000 births", 1, "low",
      "Deaths of babies under one year old for every 1,000 live births.",
      la=I("infant-mortality-per-1000-live-births-wmca")),
    m("prevent", "Health", "Preventable deaths", "Preventable deaths", "per 100,000 people", 0, "low",
      "Deaths from causes considered preventable for every 100,000 residents, adjusted for age.",
      ward=WB("lpr01")),
    m("obese6", "Health", "Obesity in Year 6 children", "Year 6 obesity", "%", 1, "low",
      "Share of children aged 10 to 11 measured as living with obesity. Ward figures combine three school years, so they differ slightly from council figures.",
      la=I("percent-obese-in-year-6-wmca"), ward=F("year-6-prevalence-of-obesity-including-severe-obesity-3-years-data-combined-birmingham-wards")),
    m("obeser", "Health", "Obesity in Reception children", "Reception obesity", "%", 1, "low",
      "Share of children aged 4 to 5 measured as living with obesity. Ward figures combine three school years, so they differ slightly from council figures.",
      la=I("percentage-obese-in-reception-year-wmca"), ward=F("reception-prevalence-of-obesity-including-severe-obesity-3-years-data-combined-birmingham-wards")),
    m("diabetes", "Health", "Diabetes, aged 17 and over", "Diabetes", "%", 1, "low",
      "Share of registered patients aged 17 and over with diabetes. Estimated by sharing GP practice figures out to wards.",
      ward=F("diabetes-qof-prevalence-birmingham-wards")),
    m("inactive", "Health", "Physically inactive adults", "Inactive adults", "%", 1, "low",
      "Share of adults who do less than 30 minutes of moderate activity a week.",
      la=I("percentage-of-adults-who-are-inactive-wmca")),
    m("mmr", "Health", "MMR vaccination by age 5", "MMR, two doses", "%", 1, "high",
      "Share of children who have had two doses of the measles, mumps and rubella vaccine by their fifth birthday.",
      la=F("vaccination-coverage-mmr-for-two-doses-5-years-old-wmca")),
    m("flu", "Health", "Flu vaccination, 65 and over", "Flu jab, 65+", "%", 1, "high",
      "Share of people aged 65 and over who had a flu vaccination that winter.",
      la=F("vaccination-coverage-flu-aged-65-and-over-wmca")),
    m("teen", "Health", "Under-18 conceptions", "Under-18 conceptions", "per 1,000 girls", 1, "low",
      "Conceptions in girls under 18 for every 1,000 girls aged 15 to 17.",
      la=I("under-18-conception-rate-1000-wmca")),
    m("gp", "Health", "Doctor and GP locations", "GP locations", "per 1,000 people", 2, "high",
      "Places where doctors practise for every 1,000 residents. It includes some private clinics as well as NHS GP surgeries.",
      la=I("number-of-doctorgp-locations-per-1000-population-wmca"), ward=I("number-of-doctorgp-locations-per-1000-population-wmca-wards-2025"), msoa=I("number-of-doctorgp-locations-per-1000-population-wmca-msoa-2021")),
    # Learning
    m("ks2", "Learning", "Expected standard at age 11", "Age 11 standard", "%", 0, "high",
      "Share of pupils reaching the expected standard in reading, writing and maths at the end of primary school. Ward figures are for one earlier year.",
      la=I("percentage-of-pupils-meeting-the-expected-standard-at-ks2-in-reading-writing-and-maths-wmca"), ward=WB("eo02", 100)),
    m("a8", "Learning", "Attainment 8 score at GCSE", "GCSE attainment", "points", 1, "high",
      "Average score per pupil across eight GCSE-level subjects, out of 90. Ward figures are for one earlier year.",
      la=I("average-attainment-8-score-wmca"), ward=WB("eo04")),
    m("gcse5", "Learning", "Grade 5 or above in English and maths", "Strong GCSE pass", "%", 1, "high",
      "Share of pupils who got grade 5 or above in both English and maths GCSE.",
      la=I("percentage-achieving-9-5-in-english-and-maths-wmca")),
    m("l3", "Learning", "Level 3 qualification by age 19", "Level 3 by 19", "%", 1, "high",
      "Share of young people with two A levels, or the equivalent, by age 19.",
      la=I("percentage-19-year-olds-qualified-to-level-3-wmca")),
    m("fsm", "Learning", "Pupils taking free school meals", "Free school meals", "%", 1, None,
      "Share of pupils who are eligible for free school meals and take them.",
      la=I("percentage-of-pupils-taking-free-school-meals-wmca")),
    m("absence", "Learning", "School absence", "School absence", "%", 1, "low",
      "Share of possible school sessions missed, whether or not the absence was authorised.",
      la=I("overall-absence-rate-all-schools-wmca")),
    m("susp", "Learning", "Suspensions from secondary school", "Suspensions", "per 100 pupils", 1, "low",
      "Suspensions for every 100 secondary school pupils. One pupil can be suspended more than once.",
      la=I("fixed-period-exclusions-secondary-percentage-pupils-wmca")),
    m("neet", "Learning", "Not in education, employment or training", "NEET, 16 to 17", "%", 1, "low",
      "Share of people aged 16 and 17 who are not in education, employment or training, or whose activity is not known.",
      la=I("percentage-neet-inc-not-known-16-17-year-olds-wmca")),
    m("degree", "Learning", "Residents with a degree or higher", "Degree or higher", "%", 1, "high",
      "Share of residents aged 16 and over whose highest qualification is at Level 4 or above, such as a degree, from the 2021 Census.",
      ward=("census", "qual", "Level 4 or above")),
    m("noqual", "Learning", "Residents with no qualifications", "No qualifications", "%", 1, "low",
      "Share of residents aged 16 and over with no formal qualifications, from the 2021 Census.",
      ward=("census", "qual", "None")),
    # Safety
    m("offences", "Safety", "Recorded crime, all councils", "Recorded crime", "per 1,000 people", 1, "low",
      "All police-recorded crime except fraud over 12 months, for every 1,000 residents.",
      la=I("total-recorded-offences-excluding-fraud-per-1000-population-wmca")),
    m("vwi", "Safety", "Violence with injury", "Violence with injury", "per 1,000 people", 2, "low",
      "Police-recorded violence where someone was injured, over 12 months, for every 1,000 residents.",
      la=I("violence-against-the-person-with-injury-per-1000-population-wmca")),
    m("robbery", "Safety", "Robbery", "Robbery", "per 1,000 people", 2, "low",
      "Police-recorded robbery over 12 months, for every 1,000 residents.",
      la=I("robbery-per-1000-population-wmca")),
    m("crime", "Safety", "Street-level crime", "Street-level crime", "per 1,000 people", 1, "low",
      "Crimes with a mapped location over 12 months, for every 1,000 residents, not counting anti-social behaviour. City-centre wards look high because many more people visit than live there.",
      ward=("crime", None)),
    m("violence", "Safety", "Violence and sexual offences", "Violence", "per 1,000 people", 1, "low",
      "Violent and sexual offences with a mapped location over 12 months, for every 1,000 residents.",
      ward=("crime", "Violence and sexual offences")),
    m("vehicle", "Safety", "Vehicle crime", "Vehicle crime", "per 1,000 people", 1, "low",
      "Theft of and from vehicles over 12 months, for every 1,000 residents.",
      ward=("crime", "Vehicle crime")),
    m("burglary", "Safety", "Burglary", "Burglary", "per 1,000 people", 1, "low",
      "Burglaries over 12 months, for every 1,000 residents.",
      ward=("crime", "Burglary")),
    m("shoplift", "Safety", "Shoplifting", "Shoplifting", "per 1,000 people", 1, "low",
      "Shoplifting over 12 months, for every 1,000 residents.",
      ward=("crime", "Shoplifting")),
    m("asb", "Safety", "Anti-social behaviour", "Anti-social behaviour", "per 1,000 people", 1, "low",
      "Anti-social behaviour incidents over 12 months, for every 1,000 residents.",
      ward=("crime", "Anti-social behaviour")),
    m("crimen", "Safety", "Crimes in the neighbourhood", "Crimes nearby", "crimes", 0, "low",
      "Number of crimes with a mapped location over 12 months, not counting anti-social behaviour. A count, not a rate: most LSOAs have 1,000 to 3,000 residents. Police move locations slightly to protect privacy.",
      lsoa=("crime", None)),
    m("violencen", "Safety", "Violent and sexual offences in the neighbourhood", "Violence nearby", "offences", 0, "low",
      "Number of violent and sexual offences with a mapped location over 12 months. A count, not a rate.",
      lsoa=("crime", "Violence and sexual offences")),
    m("vehiclen", "Safety", "Vehicle crimes in the neighbourhood", "Vehicle crime nearby", "crimes", 0, "low",
      "Number of thefts of and from vehicles over 12 months. A count, not a rate.",
      lsoa=("crime", "Vehicle crime")),
    m("fires", "Safety", "Fires attended", "Fires attended", "fires", 0, "low",
      "Fires attended by West Midlands Fire Service over five years, including rubbish and vehicle fires. A count, not a rate.",
      ward=("fires",), lsoa=("fires",)),
    # Environment
    m("co2", "Environment", "Carbon dioxide emissions", "CO₂ emissions", "tonnes per person", 1, "low",
      "Estimated carbon dioxide emissions from all sources in the area, divided by the number of residents.",
      la=I("total-co2-emissions-per-capita-wmca")),
    m("recycle", "Environment", "Household waste recycled", "Recycling", "%", 1, "high",
      "Share of household waste sent for reuse, recycling or composting.",
      la=I("percentage-household-waste-recycled-wmca")),
    m("waste", "Environment", "Household waste per person", "Waste per person", "kg", 0, "low",
      "Household waste collected in the year for each resident.",
      la=I("household-waste-per-head-of-population-wmca")),
    m("flytip", "Environment", "Fly-tipping", "Fly-tipping", "per 1,000 people", 1, "low",
      "Fly-tipping incidents recorded in the year, for every 1,000 residents.",
      la=I("fly-tipping-incidents-per-1000-people-wmca")),
    m("pm25", "Environment", "Deaths linked to particle pollution", "Deaths and air pollution", "%", 1, "low",
      "Estimated share of deaths of people aged 30 and over linked to long-term exposure to fine particles (PM2.5).",
      la=I("fraction-of-mortality-attributable-to-particulate-air-pollution-new-method-wmca")),
    m("heat", "Environment", "Hottest day of the year", "Hottest day", "°C", 1, None,
      "Estimated highest air temperature in each year, from Met Office gridded data.",
      ward=("heat",)),
    # Getting around
    m("rail15", "Getting around", "Within a 15-minute walk of a station", "Station within 15 min", "%", 0, "high",
      "Share of people who live less than a 15-minute walk from a rail station.",
      la=I("percentage-within-a-15-minute-walk-of-their-nearest-rail-station-wmca"), msoa=I("percentage-within-a-15-minute-walk-of-their-nearest-rail-station-wmca-msoa-2021")),
    m("lib15", "Getting around", "Within a 15-minute walk of a library", "Library within 15 min", "%", 0, "high",
      "Share of people who live less than a 15-minute walk from a library.",
      la=I("percentage-within-a-15-minute-walk-of-their-nearest-library-wmca"), msoa=I("percentage-within-a-15-minute-walk-of-their-nearest-library-wmca-msoa-2021")),
    m("pt", "Getting around", "Travel to work by public transport", "Public transport to work", "%", 1, None,
      "Share of residents who use public transport to get to work.",
      ward=WB("es04")),
    m("walk", "Getting around", "Walk to work", "Walk to work", "%", 1, None,
      "Share of workers aged 16 to 74 who mainly walk to work, from the Census. The 2021 Census was taken during the pandemic, when more people worked from home.",
      la=I("travel-to-work-on-foot-percentage-of-pop-aged-16-74-wmca"), ward=I("travel-to-work-on-foot-percentage-of-pop-aged-16-74-birmingham-wards")),
    m("cycle", "Getting around", "Cycle to work", "Cycle to work", "%", 1, None,
      "Share of workers aged 16 to 74 who mainly cycle to work, from the Census. The 2021 Census was taken during the pandemic, when more people worked from home.",
      la=I("travel-to-work-by-bicycle-percentage-of-pop-aged-16-74-wmca"), ward=I("travel-to-work-by-bicycle-percentage-of-pop-aged-16-74-birmingham-wards")),
    m("cars2", "Getting around", "Two-car households", "Two-car households", "%", 1, None,
      "Share of households with exactly two cars or vans, from the Census.",
      la=I("percentage-of-households-with-2-cars-or-vans-wmca"), ward=I("percentage-of-households-with-2-cars-or-vans-birmingham-wards")),
    m("ev", "Getting around", "Public electric car chargers", "Car chargers", "per 100,000 people", 1, "high",
      "Public charging devices of any speed for every 100,000 residents.",
      la=I("public-electric-vehicle-charging-devices-all-per-100000-population-wmca")),
    m("gigabit", "Getting around", "Gigabit broadband available", "Gigabit broadband", "%", 1, "high",
      "Share of premises that could get a gigabit-capable broadband service. Ward figures are for one earlier year.",
      la=I("percentage-gigabit-availability-wmca"), ward=WB("ci01")),
    # People
    m("pop", "People", "Population", "Population", "people", 0, None,
      "Estimated number of residents.",
      la=I("total-population-rounded-wmca"), ward=("pop", "All Ages")),
    m("under16", "People", "Residents under 16", "Under 16", "%", 1, None,
      "Share of residents aged 0 to 15.",
      la=I("percentage-population-aged-0-15-wmca"), ward=I("percentage-population-aged-0-15-birmingham-wards")),
    m("over65", "People", "Residents aged 65 and over", "65 and over", "%", 1, None,
      "Share of residents aged 65 and over.",
      ward=("pop", "Aged 65+")),
    m("abroad", "People", "Residents born outside the UK", "Born outside the UK", "%", 1, None,
      "Share of residents born outside the UK, from the 2021 Census.",
      ward=("census", "birth", "Outside the UK")),
    m("noenglish", "People", "Residents who cannot speak English", "Cannot speak English", "%", 1, None,
      "Share of residents who cannot speak English, from the Census.",
      la=I("percentage-cannot-speak-english-wmca"), ward=I("percentage-cannot-speak-english-birmingham-wards")),
    m("goodhealth", "Health", "Residents in good or very good health", "Good health", "%", 1, "high",
      "Share of residents who described their health as good or very good in the 2021 Census. Not adjusted for age.",
      ward=("census", "health", ("Very good", "Good"))),
    m("birthsn", "People", "Babies born", "Babies born", "births", 0, None,
      "Live births to mothers living in the area. A count, not a rate.",
      ward=("livebirths",), lsoa=("livebirths",)),
    m("voters", "People", "Registered voters", "Registered voters", "%", 1, "high",
      "People on the electoral register as a share of residents aged 18 and over. Not everyone aged 18 and over can vote.",
      ward=WB("cp01")),
    # Deprivation
    m("imdscore", "Deprivation", "Deprivation score", "Deprivation score", "score", 1, "low",
      "Index of Multiple Deprivation 2025 score. Higher means more deprived. It combines income, work, education, health, crime, housing and environment.",
      ward=("imdward",)),
] + [
    m("imd" + key, "Deprivation", name, short, "percentile", 0, "low", desc +
      " Shown as the share of England's 33,755 neighbourhoods that are less deprived, so 90 means among the most deprived 10%.",
      lsoa=("imd", field))
    for key, name, short, field, desc in [
        ("all", "Overall deprivation", "Overall deprivation", "index_of_multiple_deprivation_imd_rank", "Index of Multiple Deprivation 2025, all domains combined."),
        ("inc", "Income deprivation rank", "Income", "income_rank", "People on low incomes."),
        ("emp", "Employment deprivation rank", "Employment", "employment_rank", "Working-age people shut out of work."),
        ("edu", "Education deprivation rank", "Education and skills", "education_skills_and_training_rank", "Attainment and skills."),
        ("hea", "Health deprivation rank", "Health and disability", "health_deprivation_and_disability_rank", "Early death, poor health and disability."),
        ("cri", "Crime deprivation rank", "Crime", "crime_rank", "Risk of being a victim of crime."),
        ("bar", "Housing and services deprivation rank", "Housing and services", "barriers_to_housing_and_services_rank", "Access to housing and local services."),
        ("env", "Living environment deprivation rank", "Living environment", "living_environment_rank", "Housing quality, air quality and road safety."),
        ("chi", "Child poverty rank", "Child poverty (IDACI)", "income_deprivation_affecting_children_index_idaci_rank", "Children in income-deprived families."),
        ("old", "Pensioner poverty rank", "Pensioner poverty (IDAOPI)", "income_deprivation_affecting_older_people_idaopi_rank", "People aged 60 and over in income-deprived households."),
    ]
]

# Census tables for "who lives here": id, title, dataset, function from a row to a group (None drops the row)
ETH = {"Asian, Asian British": "Asian", "Black, African, Caribbean, Black British": "Black",
       "Mixed, multiple ethnic groups": "Mixed", "Other ethnic group": "Other", "White": "White"}
AGE = {"Aged 4 years and under": "0 to 9", "Aged 5 to 9 years": "0 to 9", "Aged 10 to 14 years": "10 to 19", "Aged 15 to 19 years": "10 to 19",
       "Aged 20 to 24 years": "20 to 29", "Aged 25 to 29 years": "20 to 29", "Aged 30 to 34 years": "30 to 39", "Aged 35 to 39 years": "30 to 39",
       "Aged 40 to 44 years": "40 to 49", "Aged 45 to 49 years": "40 to 49", "Aged 50 to 54 years": "50 to 59", "Aged 55 to 59 years": "50 to 59",
       "Aged 60 to 64 years": "60 to 69", "Aged 65 to 69 years": "60 to 69", "Aged 70 to 74 years": "70 to 79", "Aged 75 to 79 years": "70 to 79",
       "Aged 80 to 84 years": "80 and over", "Aged 85 years and over": "80 and over"}
QUAL = {"No qualifications": "None", "Level 1 and entry level qualifications": "Level 1", "Level 2 qualifications": "Level 2",
        "Apprenticeship": "Apprenticeship", "Level 3 qualifications": "Level 3", "Level 4 qualifications and above": "Level 4 or above", "Other qualifications": "Other"}
CENSUS = [
    ("age", "Age", "census-2021-age-by-bands-birmingham-wards", lambda a, b: AGE[a],
     ["0 to 9", "10 to 19", "20 to 29", "30 to 39", "40 to 49", "50 to 59", "60 to 69", "70 to 79", "80 and over"]),
    ("eth", "Ethnic group", "census-2021-ethnicity-birmingham-wards", lambda a, b: ETH[a], ["White", "Asian", "Black", "Mixed", "Other"]),
    ("religion", "Religion", "census-2021-religion-birmingham-wards", lambda a, b: a,
     ["Christian", "Muslim", "No religion", "Sikh", "Hindu", "Buddhist", "Jewish", "Other religion", "Not answered"]),
    ("tenure", "Housing tenure", "census-2021-tenure-of-household-birmingham-wards", lambda a, b: {"Lives rent free": "Rent free"}.get(a, a),
     ["Owned", "Private rented", "Social rented", "Shared ownership", "Rent free"]),
    ("qual", "Highest qualification, aged 16 and over", "census-2021-highest-level-of-qualification-birmingham-wards", lambda a, b: QUAL[a],
     ["None", "Level 1", "Level 2", "Apprenticeship", "Level 3", "Level 4 or above", "Other"]),
    ("health", "General health", "census-2021-general-health-birmingham-wards", lambda a, b: a.replace(" health", ""),
     ["Very good", "Good", "Fair", "Bad", "Very bad"]),
    ("job", "Occupation", "census-2021-occupation-birmingham-wards", lambda a, b: re.sub(r"^\d\. ", "", a).replace(" occupations", "").replace(" and senior officials", ""),
     ["Managers, directors", "Professional", "Associate professional and technical", "Administrative and secretarial", "Skilled trades",
      "Caring, leisure and other service", "Sales and customer service", "Process, plant and machine operatives", "Elementary"]),
    ("birth", "Country of birth", "census-2021-country-of-birth-birmingham-wards", lambda a, b: "UK" if b == "United Kingdom" else "Outside the UK", ["UK", "Outside the UK"]),
]


# ------------------------------------------------------------- transformation

class Builder:
    def __init__(self):
        self.areas = {"la": list(LA)}
        self.names = {"la": [LA[c] for c in LA]}
        self.cache = {}

    def once(self, key, fn):
        if key not in self.cache:
            self.cache[key] = fn()
        return self.cache[key]

    # Area lists come from the boundary and lookup tables, so everything lines up with the maps.
    def load_areas(self):
        wards = fetch("boundaries-wards-2022-birmingham", select="wd21cd,wd21nm")
        wards.sort(key=lambda r: r["wd21nm"])
        self.areas["ward"], self.names["ward"] = [r["wd21cd"] for r in wards], [r["wd21nm"].replace(" and ", " & ") for r in wards]
        look = fetch("lsoa-2021-to-ward-2026-to-la-best-fit", where="lad26nm='Birmingham'")
        look.sort(key=lambda r: r["lsoa21nm"])
        self.areas["lsoa"], self.names["lsoa"] = [r["lsoa21cd"] for r in look], [r["lsoa21nm"] for r in look]
        self.lsoa_ward = [self.areas["ward"].index(r["wd26cd"]) for r in look]
        ms = fetch("msoa-2021-to-ward-2025-to-la-best-fit", where="lad25nm='Birmingham'")
        ms.sort(key=lambda r: r["msoa21nm"])
        self.areas["msoa"], self.names["msoa"] = [r["msoa21cd"] for r in ms], [r["msoa21nm"] for r in ms]
        self.msoa_ward = [self.areas["ward"].index(r["wd25cd"]) for r in ms]
        for level, n in (("ward", 69), ("msoa", 132), ("lsoa", 659)):
            assert len(self.areas[level]) == n, f"expected {n} {level} areas, got {len(self.areas[level])}"
        self.index = {lv: {c: i for i, c in enumerate(cs)} for lv, cs in self.areas.items()}

    def table(self, level, dp, cells, comps, labels, sources, note=None, period_note=None, mult=1):
        """cells: {(sort_key, label): {area code: value}}, comps: {same key: {B/W/E: value}}"""
        n = len(self.areas[level])
        periods = sorted(cells)
        if level != "la" and not any("B" in c for c in comps.values()):
            comps = {p: {**comps.get(p, {}), "B": statistics.median(v for v in cells[p].values() if v is not None)} for p in periods}
            labels = {**labels, "B": f"Middle Birmingham {'ward' if level == 'ward' else level.upper()}"}
        vals, keep = [], []
        for p in periods:
            row = [None] * n
            for code, v in cells[p].items():
                if code in self.index[level] and v is not None:
                    row[self.index[level][code]] = sig(v * mult, dp)
            if sum(v is not None for v in row) >= n * 0.6:
                vals.append(row)
                keep.append(p)
        if not keep:
            raise RuntimeError("no usable periods")
        out = {"p": [p[1] for p in keep], "v": vals, "c": {}, "cl": {}, "ds": sources}
        for k in "BWE":
            series = [comps.get(p, {}).get(k) for p in keep]
            if any(v is not None for v in series):
                out["c"][k] = [sig(None if v is None else v * mult, dp) for v in series]
                out["cl"][k] = labels[k]
        if note:
            out["note"] = note
        if period_note:
            out["pn"] = period_note
        return out

    # -- published tables ------------------------------------------------------
    def level_I(self, level, metric, dataset):
        cells, comps, notes = defaultdict(dict), defaultdict(dict), set()
        for r in fetch(dataset, select="areaidentifier,arealabel,date,periodlabel,value"):
            label = str(r["periodlabel"] or r["date"][:4])
            found = re.search(r"\((12 months ending|academic)\)", label)
            if found:
                notes.add({"12 months ending": "Each point covers the 12 months to the end of that quarter.", "academic": "School years."}[found.group(1)])
            label = re.sub(r"\s*\((12 months ending|academic)\)", "", label)
            label = re.sub(r"^(\d{4}) (Q\d)$", r"\2 \1", label)
            label = re.sub(r"^(Q\d) \(.*?\) (\d{4})$", r"\1 \2", label)
            key, code, value = (r["date"], label), r["areaidentifier"], r["value"]
            if code == "AllLaInCountry_England":
                comps[key]["E"] = value
            elif code == "CombinedAuthorities_WestMidlands":
                comps[key]["W"] = value
            elif code == BHAM and level != "la":
                comps[key]["B"] = value
            else:
                if code in cells[key]:
                    raise RuntimeError(f"{dataset}: repeated row for {code} {label}")
                cells[key][code] = value
                if code == BHAM and level == "la":
                    comps[key]["B"] = value
        if metric["unit"] == "people":  # an average headcount per council is not a useful comparison
            comps = {k: {"B": v.get("B")} for k, v in comps.items()}
        return self.table(level, metric["dp"], cells, comps, MEAN, [dataset], MEAN_NOTE if metric["unit"] != "people" else None, " ".join(sorted(notes)) or None)

    def level_F(self, level, metric, dataset, opts):
        cells, comps = defaultdict(dict), defaultdict(dict)
        for r in fetch(dataset, select="area_code,area_name,sex,date,value"):
            if r["sex"] not in ("Persons", "Female", "Male"):
                continue
            key, code = (str(r["date"]), str(r["date"])), r["area_code"]
            if r["area_name"] == "England":
                comps[key]["E"] = r["value"]
            elif code == BHAM and level != "la":
                comps[key]["B"] = r["value"]
            elif "ombined" in r["area_name"]:
                comps[key]["W"] = r["value"]
            else:
                if code in cells[key]:
                    raise RuntimeError(f"{dataset}: repeated row for {code} {key}")
                cells[key][code] = r["value"]
                if code == BHAM:
                    comps[key]["B"] = r["value"]
        has_w = any("W" in c for c in comps.values())
        if level == "la" and not has_w:
            for key, row in cells.items():
                vs = [v for c, v in row.items() if c in LA and v is not None]
                if len(vs) == 7:
                    comps[key]["W"] = statistics.mean(vs)
        labels = {"B": "Birmingham", "W": "WMCA" if has_w else "WMCA average", "E": "England"}
        return self.table(level, metric["dp"], cells, comps, labels, [dataset],
                          None if has_w or level != "la" else "The WMCA figure is a simple average of the seven councils.")

    def level_WB(self, level, metric, column, mult):
        rows = self.once("wb", lambda: fetch("birmingham-s-wellbeing-index-2026-values"))
        # The ward name and ward code columns are swapped in this dataset.
        code = lambda r: next(v for v in (r["ward_name"], r["ward_code"]) if re.match(r"E05\d{6}$", v))
        vals = {code(r): r[column] for r in rows}
        mid = statistics.median(v for v in vals.values() if v is not None)
        key = ("a", "2026 index")
        return self.table(level, metric["dp"], {key: vals}, {key: {"B": mid}}, {"B": "Middle Birmingham ward"},
                          ["birmingham-s-wellbeing-index-2026-values", "birmingham-s-wellbeing-index-2026-metadata"],
                          "The comparison line is the middle ward when all 69 are put in order.", None, mult)

    # -- derived tables --------------------------------------------------------
    def ward_pop(self):
        def load():
            rows = fetch("population-estimates-by-sex-and-age-wmca-wards", select="date,geography_code,c_age_name,obs_value",
                         where="local_authority_name='Birmingham' and gender_name='Total'")
            latest = max(r["date"] for r in rows)
            out = defaultdict(dict)
            for r in rows:
                if r["date"] == latest:
                    out[r["c_age_name"]][r["geography_code"]] = r["obs_value"]
            return latest[:4], out
        return self.once("pop", load)

    def level_pop(self, level, metric, age):
        year, pop = self.ward_pop()
        key, tot = (year, year), pop["All Ages"]
        src = ["population-estimates-by-sex-and-age-wmca-wards"]
        if age == "All Ages":
            mid = statistics.mean(tot.values())
            return self.table(level, 0, {key: tot}, {key: {"B": mid}}, {"B": "Average Birmingham ward"}, src)
        vals = {c: 100 * v / tot[c] for c, v in pop[age].items()}
        return self.table(level, metric["dp"], {key: vals}, {key: {"B": 100 * sum(pop[age].values()) / sum(tot.values())}}, MEAN, src)

    def level_claimants(self, level, metric):
        ds = "claimant-count-birmingham-wards-5years"
        year, pop = self.ward_pop()
        work = {c: sum(pop[a][c] for a in ("Aged 16 to 24", "Aged 25 to 49", "Aged 50 to 64")) for c in self.areas["ward"]}
        cells, tot = defaultdict(dict), defaultdict(float)
        for r in fetch(ds, select="date,geography_code,obs_value", where="gender_name='Total' and age_name='All categories: Age 16+'"):
            key = month_key(r["date"])
            cells[key][r["geography_code"]] = 100 * r["obs_value"] / work[r["geography_code"]]
            tot[key] += r["obs_value"]
        comps = {k: {"B": 100 * v / sum(work.values())} for k, v in tot.items()}
        return self.table(level, metric["dp"], cells, comps, MEAN, [ds, "population-estimates-by-sex-and-age-wmca-wards"])

    def level_ta(self, level, metric):
        ds = "total-number-of-households-in-temporary-accommodation-with-children-wmca"
        prow = fetch("total-population-rounded-wmca", select="areaidentifier,date,value")
        latest = max(r["date"] for r in prow)
        pop = {r["areaidentifier"]: r["value"] for r in prow if r["date"] == latest}
        cells, comps = defaultdict(dict), defaultdict(dict)
        for r in fetch(ds, select="areaidentifier,date,periodlabel,value"):
            key, c = (r["date"], r["periodlabel"]), r["areaidentifier"]
            if c in LA and r["value"] is not None:
                cells[key][c] = 1e4 * r["value"] / pop[c]
                if c == BHAM:
                    comps[key]["B"] = cells[key][c]
        for key, row in cells.items():
            if len(row) == 7:
                comps[key]["W"] = sum(row[c] * pop[c] for c in row) / sum(pop[c] for c in row)
        return self.table(level, metric["dp"], cells, comps, {"B": "Birmingham", "W": "WMCA"}, [ds, "total-population-rounded-wmca"],
                          "The WMCA figure covers all seven councils together, and is blank when a council did not report. No England figure is shown because the published one is a count per council.")

    def crimes(self, level):
        field = {"ward": "ward_code", "lsoa": "lsoa_code"}[level]

        def load():
            out, start = [], 2023
            for year in range(start, dt.date.today().year + 1):  # one year at a time keeps each request small
                out += fetch("west-midlands-police-crime", select=f"date,{field},crime_type,count(*) as n",
                             where=f"local_authority_name='Birmingham' and date>=date'{year}-01' and date<date'{year + 1}-01'",
                             group_by=f"date,{field},crime_type")
            return out
        return field, self.once("crime" + level, load)

    def level_crime(self, level, metric, kind):
        field, rows = self.crimes(level)
        by_month = defaultdict(lambda: defaultdict(int))
        for r in rows:
            t = r["crime_type"]
            if (t == kind) if kind else (t != "Anti-social behaviour"):
                by_month[r["date"][:7]][r[field]] += r["n"]
        months = sorted({r["date"][:7] for r in rows})
        ends = range(11, len(months)) if level == "ward" else range(len(months) - 1, 10, -12)
        _, pop = self.ward_pop()
        tot = pop["All Ages"]
        cells, comps = {}, {}
        for e in ends:
            window = months[e - 11:e + 1]
            s = {c: sum(by_month[w].get(c, 0) for w in window) for c in self.areas[level]}
            key = month_key(months[e])
            if level == "ward":
                cells[key] = {c: 1000 * v / tot[c] for c, v in s.items()}
                comps[key] = {"B": 1000 * sum(s.values()) / sum(tot.values())}
            else:
                cells[key] = s
                comps[key] = {"B": statistics.median(s.values())}
        src = ["west-midlands-police-crime"] + (["population-estimates-by-sex-and-age-wmca-wards"] if level == "ward" else [])
        return self.table(level, metric["dp"], cells, comps, {"B": "Birmingham" if level == "ward" else "Middle Birmingham LSOA"}, src, None,
                          "Each point covers the 12 months to the end of that month.")

    def level_fires(self, level, metric):
        field = {"ward": "ward", "lsoa": "lsoa21cd"}[level]
        end = fetch("wmfs-incidents", select="max(incident_date) as d", limit=1)[0]["d"][:10]
        start = f"{int(end[:4]) - 5}-04-01"
        rows = fetch("wmfs-incidents", select=f"{field},count(*) as n", group_by=field,
                     where=f"district='Birmingham' and incident_date>=date'{start}' and definition in ('Outdoor Fire','Property or Vehicle Fires','Chimney Fire Dwelling')")
        if level == "ward":
            norm = lambda s: re.sub(r"[^a-z]", "", (s or "").lower().replace(" and ", "").replace("&", ""))
            code = {norm(n): c for n, c in zip(self.names["ward"], self.areas["ward"])}
            vals = {code[norm(r[field])]: r["n"] for r in rows if norm(r[field]) in code}
            if len(vals) < 69:
                raise RuntimeError(f"fires: only {len(vals)} wards matched")
        else:
            vals = {c: 0 for c in self.areas["lsoa"]}
            vals.update({r[field]: r["n"] for r in rows if r[field] in vals})
        key = (end, f"{int(end[:4]) - 5} to {end[:4]}")
        return self.table(level, 0, {key: vals}, {key: {"B": statistics.median(vals.values())}}, {"B": f"Middle Birmingham {'ward' if level == 'ward' else 'LSOA'}"},
                          ["wmfs-incidents"], None, "Five years, April to March.")

    def level_heat(self, level, metric):
        cells = defaultdict(dict)
        for r in fetch("yearly-minimum-and-maximum-temperatures-birmingham-wards", select="ward_code,year,yearly_max"):
            cells[(r["year"][:4], r["year"][:4])][r["ward_code"]] = r["yearly_max"]
        comps = {k: {"B": statistics.mean(v.values())} for k, v in cells.items()}
        return self.table(level, metric["dp"], cells, comps, {"B": "Average of Birmingham wards"}, ["yearly-minimum-and-maximum-temperatures-birmingham-wards"])

    def level_livebirths(self, level, metric):
        ds = {"ward": "live-births-birmingham-wards", "lsoa": "live-births-birmingham-lsoa"}[level]
        rows = fetch(ds, select="date,geography_code,obs_value")
        key = (rows[0]["date"], rows[0]["date"][:4])
        vals = {r["geography_code"]: r["obs_value"] for r in rows}
        return self.table(level, 0, {key: vals}, {key: {"B": statistics.median(vals.values())}},
                          {"B": f"Middle Birmingham {'ward' if level == 'ward' else 'LSOA'}"}, [ds])

    def imd(self):
        return self.once("imd", lambda: fetch("imd-indices-of-deprivation-2025-wmca-lsoa-2021",
                         select="lsoa_code_2021,local_authority_name_2024," + ",".join(x["src"]["lsoa"][1] for x in METRICS if x["src"].get("lsoa", [""])[0] == "imd")))

    def level_imd(self, level, metric, field):
        rows = self.imd()
        pct = lambda r: 100 * (N_LSOA_ENGLAND - r[field]) // N_LSOA_ENGLAND  # rounded down: nowhere is worse than 100%
        vals = {r["lsoa_code_2021"]: pct(r) for r in rows}
        key = ("2025", "2025")
        comps = {"B": statistics.median(pct(r) for r in rows if r["local_authority_name_2024"] == "Birmingham"),
                 "W": statistics.median(vals.values()), "E": 50}
        return self.table(level, 0, {key: vals}, {key: comps}, {"B": "Middle Birmingham LSOA", "W": "Middle WMCA LSOA", "E": "Middle England LSOA"},
                          ["imd-indices-of-deprivation-2025-wmca-lsoa-2021"], "The middle neighbourhood in England is always at 50.")

    def level_imdward(self, level, metric):
        rows = fetch("imd-indices-of-deprivation-2025-wmca-wards-2024", select="ward_code_2024,local_authority_name_2024,index_of_multiple_deprivation_imd_score")
        f = "index_of_multiple_deprivation_imd_score"
        key = ("2025", "2025")
        b = statistics.median(r[f] for r in rows if r["local_authority_name_2024"] == "Birmingham")
        return self.table(level, metric["dp"], {key: {r["ward_code_2024"]: r[f] for r in rows}},
                          {key: {"B": b, "W": statistics.median(r[f] for r in rows)}}, {"B": "Middle Birmingham ward", "W": "Middle WMCA ward"},
                          ["imd-indices-of-deprivation-2025-wmca-wards-2024"])

    def epc(self):
        def load():
            look = {r["postcode"]: r for r in fetch("postcodes-latest-wmca", select="postcode,osward,lsoa21", where="local_authority_name='Birmingham'")}
            text = fetch("domestic-energy-performance-certificate-epc-data", "csv", delimiter=",",
                         select="postcode,current_energy_rating,construction_age_band,total_floor_area")
            groups, matched, total = {"ward": defaultdict(list), "lsoa": defaultdict(list), "all": defaultdict(list)}, 0, 0
            for r in csv.DictReader(io.StringIO(text)):
                total += 1
                p = look.get(r["postcode"])
                if not p:
                    continue
                matched += 1
                age = r["construction_age_band"].lower()
                year = re.search(r"\d{4}", age)
                old = None if not year else ("before" in age or int(year.group()) < 1930)
                rec = (r["current_energy_rating"] in ("A", "B", "C") if r["current_energy_rating"] else None, old, float(r["total_floor_area"] or 0) or None)
                groups["ward"][p["osward"]].append(rec)
                groups["lsoa"][p["lsoa21"]].append(rec)
                groups["all"][""].append(rec)
            print(f"  EPC: {matched:,} of {total:,} certificates matched to an area")
            if matched < 0.95 * total:
                raise RuntimeError("EPC postcode match rate is too low")
            return groups
        return self.once("epc", load)

    def level_epc(self, level, metric, what):
        g = self.epc()
        pos = {"c": 0, "old": 1, "floor": 2}[what]

        def stat(recs):
            vals = [r[pos] for r in recs if r[pos] is not None]
            if len(vals) < 30:
                return None
            return statistics.median(vals) if what == "floor" else 100 * sum(vals) / len(vals)
        key = ("a", "Latest certificates")
        return self.table(level, metric["dp"], {key: {c: stat(v) for c, v in g[level].items()}}, {key: {"B": stat(g["all"][""])}},
                          {"B": "Birmingham"}, ["domestic-energy-performance-certificate-epc-data", "postcodes-latest-wmca"])

    def census(self):
        def load():
            out = {}
            for id, title, ds, fn, order in CENSUS:
                t = defaultdict(lambda: [0] * 69)
                for r in fetch(ds):
                    t[fn(r["attribute_tier_1"], r.get("attribute_tier_2"))][self.index["ward"][r["geography_code"]]] += r["value"]
                assert set(t) == set(order), f"{id}: categories changed: {set(t) ^ set(order)}"
                tot = [sum(t[k][i] for k in order) for i in range(69)]
                out[id] = {"t": title, "ds": ds, "k": order,
                           "v": [[sig(100 * t[k][i] / tot[i], 1) for i in range(69)] for k in order],
                           "b": [sig(100 * sum(t[k]) / sum(tot), 1) for k in order]}
            return out
        return self.once("census", load)

    def level_census(self, level, metric, table, cat):
        t = self.census()[table]
        cats = cat if isinstance(cat, tuple) else (cat,)
        rows = [t["k"].index(c) for c in cats]
        key = ("2021", "2021")
        vals = {c: sum(t["v"][r][i] for r in rows) for i, c in enumerate(self.areas["ward"])}
        return self.table(level, metric["dp"], {key: vals}, {key: {"B": sum(t["b"][r] for r in rows)}}, MEAN, [t["ds"]])

    def build(self, metric, level):
        kind, *args = metric["src"][level]
        return getattr(self, "level_" + kind)(level, metric, *args)


def month_key(date):
    d = dt.date.fromisoformat((date + "-01")[:10])  # dates arrive as 2026-10 or 2026-10-01
    return (d.isoformat()[:7], d.strftime("%b %Y"))


def previous():
    try:
        text = OUT.read_text()
        return {x["id"]: x for x in json.loads(text[text.index("{"):text.rindex("}") + 1])["metrics"]}
    except (OSError, ValueError, KeyError):
        return {}


def main():
    old, b, problems = previous(), Builder(), []
    b.load_areas()
    b.census(); b.ward_pop(); b.epc(); b.crimes("ward"); b.crimes("lsoa"); b.imd(); b.once("wb", lambda: fetch("birmingham-s-wellbeing-index-2026-values"))
    jobs = [(metric, level) for metric in METRICS for level in metric["src"]]

    def run(job):
        metric, level = job
        try:
            return b.build(metric, level)
        except Exception as e:  # keep going: one broken dataset should not stop the refresh
            kept = old.get(metric["id"], {}).get("levels", {}).get(level)
            problems.append(f"{metric['id']}/{level}: {e}" + (" (kept previous figures)" if kept else " (left out)"))
            return kept
    with ThreadPoolExecutor(6) as pool:
        results = list(pool.map(run, jobs))

    metrics = []
    for metric in METRICS:
        levels = {lv: r for (mm, lv), r in zip(jobs, results) if mm is metric and r}
        if levels:
            metrics.append({k: metric[k] for k in ("id", "theme", "name", "short", "unit", "dp", "good", "desc")} | {"levels": levels})
    for p in problems:
        print("WARNING", p, file=sys.stderr)
    if len(problems) > len(jobs) / 3:
        sys.exit("Too many datasets failed, so nothing was written.")
    data = {"built": dt.date.today().isoformat(), "metrics": metrics,
            "areas": {lv: {"c": b.areas[lv], "n": b.names[lv]} for lv in ("la", "ward", "msoa", "lsoa")},
            "lsoaWard": b.lsoa_ward, "msoaWard": b.msoa_ward, "census": b.census()}
    OUT.write_text("window.BRUM=" + json.dumps(data, separators=(",", ":"), ensure_ascii=False) + ";\n")
    print(f"{len(metrics)} metrics, {len(jobs) - len(problems)} of {len(jobs)} tables, {OUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
