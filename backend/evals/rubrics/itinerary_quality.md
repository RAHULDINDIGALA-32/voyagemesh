# Itinerary quality rubric

Score the generated itinerary from 1 to 5. Return JSON only:

```json
{"score": 1, "reason": "one concise sentence"}
```

- **5**: Feasible geography and timing; directly relevant; complete for the requested dates; clear and practical.
- **4**: Strong plan with only minor omissions or one minor feasibility concern.
- **3**: Usable but with notable gaps, generic activities, or a modest timing concern.
- **2**: Major feasibility, relevance, or completeness problems; substantial revision required.
- **1**: Incoherent, unsafe, fabricated as confirmed, or does not answer the request.

Evaluate feasibility, relevance, completeness, and clarity. Treat prices, availability, and bookings as unconfirmed unless the output explicitly says so.

