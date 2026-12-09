# Smart Classroom Collaboration Signals: Posture-Based State Recognition

Project name: Studio Signals Pose
Document type: System design manual
Version: v0.1 (design stage, not yet implemented)

## 1. Overview

In a shared studio or classroom, everyone is busy with their own work. Some people are concentrating, some are stuck and would like to talk to someone, and some happen to be free and glad to help. Nobody can see these states from the outside, so people have to ask out loud. That interrupts people who are focusing, and it leaves shy people stuck.

This system points an ordinary camera at the room, reads each person's body posture, decides which of three states they are in, and shows a prompt on screen:

| State | Label | Meaning |
|---|---|---|
| Focusing | Focusing | Working intently, please do not disturb |
| Wants to discuss | Needs feedback | Has a problem and wants to talk with someone |
| Open to discuss | Open to talk | Free and happy to be approached |

When someone is in "Needs feedback" and someone else is in "Open to talk", the system tells both that they can talk. People who are "Focusing" are never suggested and never disturbed.

## 2. Relationship to the previous version (Studio Signals)

The previous version used QR-code objects to stand for people, and judged state from where an object sat on the table and which way its code faced. This version keeps the logic for how states change and how prompts are shown, and replaces the layer that senses people.

| Part | Previous version | This version |
|---|---|---|
| Sensing input | Camera scans QR codes (jsQR) | Camera detects human body skeletons (pose model) |
| Identity of a person | QR content (phone / object-a / object-b) | A person in the frame, tracked frame to frame by position, labelled A, B, C |
| Source of state | Which zone the object is in (Focus / Open / Feedback) | The person's current posture |
| Facing | Direction of the QR code's top edge | Position of the nose relative to the shoulders |
| Bottom QR objects, project card | Yes | Removed |
| State flow, prompts, invite and accept, event log | Yes | Kept |
| Deployment | Static web page, no backend, no keys | Same: static web page, no backend, no keys |

Code that can be reused: the state machine and event logic in `signals.js` (hysteresis, event texts, invite and accept links), and the interface and canvas drawing in `app.js`.
Code to add: pose detection, pose features, pose classification, person tracking.
Code to remove: the `scanner.js` QR scanning, the `figures.html` print page, the project card and feedback-type objects.

## 3. How the system works

```
Camera frame
   ↓
Pose model: 33 landmarks per person
   ↓
Features: head drop, raised hand, body turn, motion, torso lean
   ↓
Posture classification: rules + temporal smoothing
   ↓
State machine: Focusing / Needs feedback / Open to talk, with hysteresis, produces prompt events
   ↓
Interface: status tag over each person, status list on the right, banner on top, event log
```

### 3.1 Pose detection

The system uses MediaPipe Pose Landmarker, running in the browser and loaded from a CDN. It is a model that has already been trained: it takes one image and returns 33 landmark coordinates for each person. These landmarks are used:

| Index | Part | Index | Part |
|---|---|---|---|
| 0 | Nose | 13 / 14 | Left / right elbow |
| 7 / 8 | Left / right ear | 15 / 16 | Left / right wrist |
| 11 / 12 | Left / right shoulder | 23 / 24 | Left / right hip |

Up to 4 people are detected in one frame (the project needs 3, with one spare).

### 3.2 Pose features

All lengths are divided by shoulder width, so distance from the camera does not change the result.

| Feature | How it is computed | What it tells apart |
|---|---|---|
| Head drop ratio | (y of shoulder midpoint − y of nose) ÷ shoulder width | Gets smaller when looking down at work, larger when the head is up |
| Hand raise height | (y of shoulder − y of wrist) ÷ shoulder width, larger of the two hands | Positive and large when a hand is raised, negative when hands are on the desk |
| Body turn | (x of nose − x of shoulder midpoint) ÷ shoulder width | Direction and amount of turning, used to tell who the person is facing |
| Shoulder width change | Current shoulder width ÷ shoulder width when facing the camera | Whether the body has turned sideways |
| Motion | Mean displacement of all landmarks over 3 seconds | Little motion when focusing, more when talking |
| Torso lean | Angle between the shoulder-midpoint to hip-midpoint line and vertical | Leaning forward over the desk (focus) or leaning back (relaxed) |

If a landmark's visibility is below 0.5, the features that need it are skipped for that frame, so occlusion does not cause false readings.

### 3.3 Rules from posture to state

| State | Condition (must be held) |
|---|---|
| Needs feedback | Hand raise height above threshold for at least 1 second |
| Focusing | Head drop ratio below threshold, wrists below the shoulders, and low motion, for at least 3 seconds |
| Open to talk | Head up, torso roughly upright, no raised hand, for at least 2 seconds |
| Undetermined | None of the above: keep the previous state and do not update |

Priority: Needs feedback > Focusing > Open to talk.

If someone raises a hand and then lowers it, the state does not jump back at once. The previous version's hysteresis is kept: a new state must last a short time before it takes over, and an old state must be gone for a short time before it is dropped, so the labels do not flicker.

Starting thresholds (to be adjusted by the calibration and testing in section 7; they are not final values):

| Parameter | Starting value |
|---|---|
| Hand raise height | 0.3 |
| Head drop ratio | 0.45 |
| Motion | 0.02 |
| Needs feedback hold time | 1 s |
| Focusing hold time | 3 s |
| Open to talk hold time | 2 s |

### 3.4 Multi-person interaction (kept from the previous version)

- Someone enters "Needs feedback" and someone is "Open to talk": the banner says "B wants to discuss. C, you can talk to B now.", and C is added to B's helper list.
- An "Open to talk" person becomes "Focusing": they are removed from the list and B is told.
- A person who needs feedback turns their face toward someone who is open: a dashed arrow appears, meaning an invitation. If the other person turns back, the line becomes solid and both show "Discussing". If the other person does not respond, it stays waiting and nothing is shown as "rejected".
- Facing is inferred from the body turn feature, combined with the two people's left-right positions in the frame, to decide whether someone is turned toward the other.
- A person who is "Focusing" is never a target for an invitation.

## 4. Does it need training?

Conclusion: no training in the first version.

| Question | Answer |
|---|---|
| Does the pose model need training? | No. MediaPipe's model has already been trained on large-scale data and is used as is. Training from scratch or fine-tuning needs thousands of labelled images, which is not realistic for a course project and not necessary |
| Does the three-state classification need training? | Not in the first version. It uses the rules above: they are readable and explainable, quick to tune, and when something goes wrong it is clear which threshold is at fault |
| When would training be needed? | If the rule-based version scores below 85% accuracy in the section 7 tests, or if people differ too much |
| What would be trained? | Not the pose model, only a very small classifier (logistic regression or k-nearest neighbours). Its input is the 6 features in section 3.2 and its output is the three states |
| How much data? | 30 seconds per state per person, 270 seconds for 3 people, about 4000 frames, with the training and test sets split by person |

Compromise (included in the first version): before use, each person does a 15-second calibration, holding "looking down at work", "head up" and "hand raised" for 5 seconds each. The system records that person's feature ranges and uses them to correct the thresholds. This adapts to individual differences (shoulder width, sitting posture, camera angle) without training.

## 5. User guide

### 5.1 Requirements

- A computer with a camera, and the latest Chrome or Edge.
- An internet connection (the pose model and scripts load from a CDN, about 10 MB the first time).
- No account, no keys, nothing to install.

### 5.2 Setup

- Put the camera at the front of the room or the front of the desk, roughly between chest and head height, facing people who are seated.
- The upper body (head, both shoulders, both hands) must be visible. Lighting should be even, with no backlight.
- Leave about one shoulder width between people so they do not block each other.
- No more than 4 people in the frame at the same time.

### 5.3 Operation

1. Open the page, click "Start camera", and allow the browser to use the camera.
2. Each person does the 15-second calibration in turn: looking down at work for 5 seconds, head up for 5 seconds, hand raised for 5 seconds.
3. After calibration, a status tag appears over each person's head, the list on the right shows everyone's state, and the banner shows prompts.
4. Day to day: look down at your work when focusing; raise a hand when you want to discuss; sit upright with your head up when you are free.
5. With no camera, or when a live demo is not convenient, click "Demo" and set each person's posture with buttons to check the interface and prompt logic.

### 5.4 State meanings and colours

| State | Colour | On-screen prompt |
|---|---|---|
| Focusing | Blue | "A is focusing." |
| Needs feedback | Orange | "B wants to discuss. Nobody is open right now." or "C, you can talk to B now." |
| Open to talk | Green | "C is open to talk." |
| Discussing | Solid green line | "B and C are discussing." |

## 6. Privacy and ethics

- All recognition runs in the browser on the local machine. Video is not uploaded, stored or recorded.
- The system processes only skeleton landmark coordinates. It does no face recognition, no identification, and does not read facial expressions.
- The system keeps no history; all states disappear when the page is closed.
- Everyone who appears in the frame must be informed and agree before use.
- States are only used to help people find each other. They are not used for grading, attendance or judging how well someone concentrates.
- "Focusing" is never shown as "this person is ignoring others", and if an invited person does not respond, no rejection is shown. The aim is that people are not disturbed, and are not judged by the pressure of being disturbed.

## 7. Testing and evaluation

### 7.1 Logic tests

In the same way as the previous version's `test.js`, a script simulates posture input frame by frame and checks: the timing conditions for state changes, hysteresis, prompt texts, invite and accept, that a focusing person is not invited, and that the list updates when someone leaves.

### 7.2 Recognition accuracy test

1. Take 3 classmates. Each performs the three postures in turn in front of the camera on instruction, 30 seconds each, 270 seconds in total.
2. A person records the true state of each segment at the same time.
3. The system outputs one state per second. Compare with the manual record and compute the confusion matrix and the precision and recall of each state.
4. Repeat under different conditions: bright and dim light, near and far seating, light and dark clothing.
5. Targets: overall accuracy of at least 85%, and recall for "Needs feedback" (raised hand) of at least 90%, because missing a request for help costs more than a false alarm.

### 7.3 Subjective evaluation

After testing, ask each classmate two questions: did the prompts disturb you, and did the state match what you intended?

## 8. Limitations

- Judging state from posture alone is an indirect guess at intent. Looking down may mean looking at a phone, and a raised hand may just be a stretch. The system can only say "looks like", not know.
- The pose model loses or misplaces landmarks under heavy occlusion (people crowded together, hands hidden by a desk).
- If someone stands up and walks around, tracking may swap their label with another person's. The first version is for seated scenes only.
- Thresholds depend on camera angle and body size, so recalibrate in a new environment.
- The camera sees only one side of the room, so facing detection is coarse and can only tell left from right.
- The same posture can mean different things in different cultures and for different people. The starting rules are only a convention for this course project.

## 9. Work plan

| Stage | Work | Output |
|---|---|---|
| 1 | Connect the pose model, draw skeletons, confirm 3 people are detected steadily | Skeleton view |
| 2 | Compute pose features and show the values live | Feature panel |
| 3 | Implement rule classification and temporal smoothing, connect to the state machine | Live tags for the three states |
| 4 | Connect multi-person prompts and the invite and accept links, remove QR code | Complete interface |
| 5 | Calibration flow, threshold tuning, Demo mode | Demonstrable version |
| 6 | Accuracy tests, write up results, decide whether to train the small classifier | Test report |
| 7 | Assemble the final delivery: web app, README, test data, report | Final submission |

## 10. Deliverables

- Web app: static files, deployable to GitHub Pages or Netlify, no backend, no keys.
- README: installation, running, setup and calibration.
- Test script: state machine logic tests.
- Evaluation record: confusion matrix and subjective evaluation.
- This manual.
