# From a museum request to a map pin

[Back to Trippy](../README.md) · [Run the evaluation](../backend/eval.ts) · [All evaluation results](evaluations.md)

A traveler asks for **“Tel Aviv Museum of Art, beaches”** on April 3–4, 2027. How does the name become a pin? What happens when a change leaves no time to walk?

This walkthrough follows the offline test. The museum and beach come from frozen Photon records. Test Garden and Test Gallery are synthetic places. The model reply and route are scripted so you can repeat the decisions without API keys.

## 1. Pick a place without inventing its location

| Stage | What happens to the museum |
| --- | --- |
| [Retrieve](../backend/place-retriever.ts) | The fixture supplies ten records. The retriever drops five controls including a wrong-country museum, swapped coordinates and duplicates. |
| Rank | The museum matches the explicit request and ranks first. Its temporary ID is 1. Bograshov Beach ranks second. |
| [Select](../backend/eval.ts) | The scripted reply chooses ID 1 for a one-hour visit at 10:00 on day one. The beach goes on day two. |
| [Validate](../backend/planner.ts) | The server looks up candidate 1 and restores its name, category, [OpenStreetMap identity](https://www.openstreetmap.org/relation/15690216) and original coordinates. An unknown ID, repeated ID or invented location fails validation. |
| [Check the pin](../backend/places.ts) | The test reads the saved trip and its day route. The first pin must match the museum name and the original point, longitude 34.7854473 and latitude 32.0781046. |

The number **1** only means “first in this shortlist.” When the traveler requests Test Garden in the next step, that garden becomes candidate 1. The museum keeps its permanent identity, `relation/15690216`.

## 2. Repair a schedule that looks plausible

The traveler asks to **“Visit Test Garden”** on day one. The scripted proposal puts the garden at 10:00 and Test Gallery at 11:00. Both visits last an hour. The route fixture returns 400 metres and 355 seconds, which rounds up to six minutes.

![Two fixed visits are rejected. A flexible second visit starts at 11:06. A flexible first visit starts at 09:54.](walking-time.svg)

The middle row is the actual day preview. The [walking scheduler](../backend/planner.ts) keeps the garden fixed, adds the walk and moves the gallery to 11:06. No second model call is needed. Separate scheduler tests exercise the other two rows using the same durations and travel gap.

## 3. Prove the edit is safe to save

The [day edit API](../backend/app.ts) returns a preview. The evaluation reads the trip again to confirm the original museum visit is still there. It then changes the garden coordinates in the proposed save. The server rejects the altered request, leaving both days untouched.

Finally the test saves the approved preview. The garden becomes the first pin, the gallery keeps the six-minute incoming walk, and day two still contains the beach. A second guest gets a 404 for the private trip and its route.

## Reproduce it

After installing dependencies, run `pnpm eval`. Look for **Explicit interest ranked first**, **Map pins match the scheduled venues**, **Replan inserts the routed walk before the second visit**, **Reject changed preview coordinates** and **Save only the approved day**. The same checks appear in the [AI evals workflow](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/workflows/evals.yml).

These checks measure the choices Trippy accepts and the data it saves. They cannot tell you whether the museum will be open on the travel date.
