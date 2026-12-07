import re


def mapped_limit(tags):
    speed = re.fullmatch(r"(\d+(?:\.\d+)?)\s*(mph|km/h)?", tags.get("maxspeed", ""))
    if not speed or any(k.startswith("maxspeed:") for k in tags):
        return
    limit = float(speed[1]) * (1.609344 if speed[2] == "mph" else 1)
    if not 0 < limit <= 160:
        return
    return round(limit, 2)
