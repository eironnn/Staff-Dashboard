// GENERATED demo dataset mirroring lib/data.ts createInitialStore() seed
// content (names/copy/amounts), extracted 2026-12-27. Do not hand-edit
// copy here without mirroring lib/data.ts; regenerate instead.
//
// Date tokens keep the demo current on every seed run (the frontend seed
// does the same via its anchor shift): "@D+3" = Manila today + 3 days,
// "@D-2T09:30:00" = that day at 09:30 Asia/Manila, "@M-1" = last month
// ("Month YYYY" prose). demo-seed.ts resolves them at seed time.

export const DEMO_DATA = {
 "appointments": [
  {
   "id": "a1",
   "petId": "p1",
   "serviceId": "sv1",
   "staffId": "s1",
   "start": "@D-2T10:00:00",
   "durationMinutes": 30,
   "status": "confirmed",
   "price": 850,
   "sickPet": false
  },
  {
   "id": "a2",
   "petId": "p2",
   "serviceId": "sv4",
   "staffId": "s3",
   "start": "@D+1T09:00:00",
   "durationMinutes": 120,
   "status": "booked",
   "price": 1450,
   "sickPet": false
  },
  {
   "id": "a3",
   "petId": "p1",
   "serviceId": "sv5",
   "staffId": "s3",
   "start": "@D-6T11:00:00",
   "durationMinutes": 60,
   "status": "completed",
   "price": 750,
   "sickPet": false
  },
  {
   "id": "a4",
   "petId": "p2",
   "serviceId": "sv6",
   "staffId": "s3",
   "start": "@D-21T15:30:00",
   "durationMinutes": 20,
   "status": "completed",
   "price": 350,
   "sickPet": false
  },
  {
   "id": "a5",
   "petId": "p1",
   "serviceId": "sv2",
   "staffId": "s2",
   "start": "@D-45T09:00:00",
   "durationMinutes": 20,
   "status": "completed",
   "price": 700,
   "sickPet": false
  },
  {
   "id": "ap-req-1",
   "petId": "p1",
   "serviceId": "sv1",
   "staffId": "s1",
   "start": "@D-1T09:30:00",
   "durationMinutes": 30,
   "status": "requestPending",
   "price": 850,
   "sickPet": true,
   "triageSummary": "Limping on the front-left paw since yesterday morning; no swelling seen."
  },
  {
   "id": "ap-req-2",
   "petId": "p2",
   "serviceId": "sv1",
   "staffId": "s1",
   "start": "@D-1T11:00:00",
   "durationMinutes": 30,
   "status": "requestPending",
   "price": 850,
   "sickPet": true,
   "triageSummary": "Not eating for two days, still drinking water."
  },
  {
   "id": "ap-conf-1",
   "petId": "p1",
   "serviceId": "sv3",
   "staffId": "s1",
   "start": "@D+0T10:00:00",
   "durationMinutes": 30,
   "status": "confirmed",
   "price": 650,
   "sickPet": false
  },
  {
   "id": "ap-req-3",
   "petId": "p2",
   "serviceId": "sv5",
   "staffId": "s3",
   "start": "@D+0T14:00:00",
   "durationMinutes": 60,
   "status": "requestPending",
   "price": 750,
   "sickPet": false
  },
  {
   "id": "ap-conf-2",
   "petId": "p2",
   "serviceId": "sv2",
   "staffId": "s2",
   "start": "@D+0T16:00:00",
   "durationMinutes": 20,
   "status": "confirmed",
   "price": 700,
   "sickPet": false
  }
 ],
 "pets": [
  {
   "id": "p1",
   "name": "Biscuit",
   "species": "dog",
   "breed": "Golden Retriever",
   "sex": "Male",
   "birthDate": "@D-2009",
   "weightKg": 31.4,
   "microchip": "PH-1184-20773",
   "photoUrl": "/img/pets/biscuit.jpg",
   "allergies": [
    "Chicken"
   ],
   "allergyFlags": [
    {
     "allergen": "Chicken",
     "severity": "moderate",
     "note": "Skin irritation within 24h; chicken-free diet since @M-7."
    }
   ],
   "chronicConditions": [
    "Early-stage arthritis — joint supplement support"
   ],
   "visits": [
    {
     "id": "vn-p1-1",
     "date": "@D-23",
     "vet": "Dr. Rafael Alvarez",
     "subjective": "Owner reports occasional stiffness after long walks; appetite and energy otherwise good.",
     "objective": "Weight 31.4 kg. Heart and lungs clear. Mild crepitus in the left elbow on flexion; no swelling.",
     "assessment": "Early-stage elbow arthritis, stable. Otherwise healthy senior adult dog.",
     "plan": "Continue glucosamine daily and weekly joint walks. Recheck in 3 months or sooner if limping worsens.",
     "dischargeInstructions": "Keep walks under 30 minutes, use the joint supplement with breakfast, and call us if he limps for more than a day.",
     "consentSigned": true
    },
    {
     "id": "vn-p1-2",
     "date": "@D-49",
     "vet": "Miguel Cruz",
     "subjective": "Scheduled anti-tick dose; owner says Biscuit tolerates the spot-on well.",
     "objective": "Skin clear at application site. Weight 31.3 kg.",
     "assessment": "Preventive care visit — no clinical concerns.",
     "plan": "Next dose in 4 weeks. Continue monthly year-round.",
     "dischargeInstructions": "Keep him dry for 48 hours after the spot-on. Bathing can resume after that.",
     "consentSigned": true
    },
    {
     "id": "vn-p1-3",
     "date": "@D-120",
     "vet": "Dr. Rafael Alvarez",
     "subjective": "Owner noticed a slight limp on the front-left paw after weekend hikes.",
     "objective": "Left forelimb: no swelling, full range of motion, mild tenderness at the elbow. Gait slightly short on the left.",
     "assessment": "Suspected early elbow arthritis flare; rule out soft-tissue injury.",
     "plan": "Rest from hiking for 2 weeks, short leash walks, start glucosamine. Recheck if not improving.",
     "dischargeInstructions": "No off-leash running or jumping for two weeks. Call us if the limp gets worse or he stops using the leg.",
     "consentSigned": false
    }
   ],
   "vaccinations": [
    {
     "id": "vx-p1-1",
     "name": "Rabies",
     "dateGiven": "@D-230",
     "dueDate": "@D+135"
    },
    {
     "id": "vx-p1-2",
     "name": "Leptospirosis",
     "dateGiven": "@D-161",
     "dueDate": "@D+23"
    },
    {
     "id": "vx-p1-3",
     "name": "Bordetella",
     "dateGiven": "@D-230",
     "dueDate": "@D-46"
    }
   ],
   "labResults": [
    {
     "id": "lb-p1-1",
     "name": "CBC blood panel",
     "date": "@D-23",
     "result": "All values within range; red-cell count 6.1 M/μL.",
     "flag": "normal"
    },
    {
     "id": "lb-p1-2",
     "name": "Thyroid (T4)",
     "date": "@D-120",
     "result": "Mildly elevated T4 — rechecking at the next visit.",
     "flag": "abnormal"
    }
   ],
   "prescriptions": [
    {
     "id": "rx-p1-1",
     "medication": "Glucosamine 500mg",
     "dosage": "1 chewable daily",
     "instructions": "Give with breakfast, ongoing.",
     "date": "@D-23"
    },
    {
     "id": "rx-p1-2",
     "medication": "Flea & Tick Spot-On",
     "dosage": "1 pipette monthly",
     "instructions": "Apply between the shoulder blades; keep dry for 48 hours.",
     "date": "@D-49"
    }
   ],
   "weightHistory": [
    {
     "date": "@D-170",
     "kg": 30.8
    },
    {
     "date": "@D-139",
     "kg": 31
    },
    {
     "date": "@D-95",
     "kg": 31.2
    },
    {
     "date": "@D-47",
     "kg": 31.3
    },
    {
     "date": "@D-23",
     "kg": 31.4
    }
   ],
   "vitals": [
    {
     "label": "Weight",
     "value": "31.4",
     "unit": "kg",
     "icon": "scale"
    },
    {
     "label": "Temperature",
     "value": "38.4",
     "unit": "°C",
     "icon": "fire"
    },
    {
     "label": "Heart rate",
     "value": "84",
     "unit": "bpm",
     "icon": "heartPulse"
    },
    {
     "label": "Weight trend",
     "value": "+0.4",
     "unit": "kg",
     "icon": "arrowUp"
    }
   ],
   "timeline": [
    {
     "id": "t1",
     "date": "@D-23",
     "title": "Annual health check",
     "detail": "Weight holding steady. Heart and lungs clear. Continue current food and keep the weekly joint walk.",
     "role": "vet",
     "staffName": "Dr. Rafael Alvarez"
    },
    {
     "id": "t2",
     "date": "@D-36",
     "title": "Nail trim and paw pads checked",
     "detail": "Paw pads healthy, nails trimmed short. No cracks or tenderness reported.",
     "role": "groomer",
     "staffName": "Ana Reyes"
    },
    {
     "id": "t3",
     "date": "@D-49",
     "title": "Anti-tick drops applied",
     "detail": "Spot-on applied between the shoulder blades. Next dose due in 4 weeks.",
     "role": "vetAssistant",
     "staffName": "Miguel Cruz"
    }
   ],
   "docs": [
    {
     "name": "Rabies certificate",
     "kind": "Certificate",
     "date": "@D-230",
     "sizeKb": 284
    },
    {
     "name": "Vaccination record 2026",
     "kind": "Record",
     "date": "@D-230",
     "sizeKb": 412
    },
    {
     "name": "Health plan summary",
     "kind": "PDF",
     "date": "@D-23",
     "sizeKb": 198
    }
   ],
   "petCode": "CP-0002PT"
  },
  {
   "id": "p2",
   "name": "Mochi",
   "species": "cat",
   "breed": "British Shorthair",
   "sex": "Female",
   "birthDate": "@D-1378",
   "weightKg": 4.6,
   "microchip": "PH-9920-44118",
   "photoUrl": "/img/pets/mochi.jpg",
   "allergies": [],
   "allergyFlags": [],
   "chronicConditions": [],
   "visits": [
    {
     "id": "vn-p2-1",
     "date": "@D-17",
     "vet": "Ana Reyes",
     "subjective": "Owner asked for help with light matting behind the ears.",
     "objective": "Light matting behind both ears; skin underneath healthy, no redness or sores. Weight 4.6 kg.",
     "assessment": "Coat matting, mild. No dermatitis.",
     "plan": "Matting removed gently. Suggested weekly brushing and a grooming slot before the coat thickens.",
     "dischargeInstructions": "Brush behind the ears twice a week. Come back if the skin looks red or the matting returns quickly.",
     "consentSigned": true
    },
    {
     "id": "vn-p2-2",
     "date": "@D-91",
     "vet": "Dr. Rafael Alvarez",
     "subjective": "Scheduled triose booster; owner says Mochi is eating and playing normally.",
     "objective": "Weight 4.6 kg. Temperature 38.8 °C. No injection-site reaction.",
     "assessment": "Healthy adult cat. Booster given.",
     "plan": "Next booster due @M+9. Continue routine preventive care.",
     "dischargeInstructions": "Watch the injection spot for swelling for 48 hours. Normal energy otherwise.",
     "consentSigned": true
    }
   ],
   "vaccinations": [
    {
     "id": "vx-p2-1",
     "name": "Feline Triose",
     "dateGiven": "@D-91",
     "dueDate": "@D+274"
    },
    {
     "id": "vx-p2-2",
     "name": "Rabies",
     "dateGiven": "@D-624",
     "dueDate": "@D-259"
    }
   ],
   "labResults": [
    {
     "id": "lb-p2-1",
     "name": "FIV/FeLV screen",
     "date": "@D-898",
     "result": "Negative for both FIV and FeLV.",
     "flag": "normal"
    }
   ],
   "prescriptions": [
    {
     "id": "rx-p2-1",
     "medication": "Revolution parasite prevention",
     "dosage": "1 tube monthly",
     "instructions": "Apply to the skin at the base of the neck.",
     "date": "@D-91"
    }
   ],
   "weightHistory": [
    {
     "date": "@D-200",
     "kg": 4.7
    },
    {
     "date": "@D-139",
     "kg": 4.7
    },
    {
     "date": "@D-78",
     "kg": 4.6
    },
    {
     "date": "@D-17",
     "kg": 4.6
    }
   ],
   "vitals": [
    {
     "label": "Weight",
     "value": "4.6",
     "unit": "kg",
     "icon": "scale"
    },
    {
     "label": "Temperature",
     "value": "38.8",
     "unit": "°C",
     "icon": "fire"
    },
    {
     "label": "Heart rate",
     "value": "172",
     "unit": "bpm",
     "icon": "heartPulse"
    },
    {
     "label": "Weight trend",
     "value": "-0.1",
     "unit": "kg",
     "icon": "arrowUp"
    }
   ],
   "timeline": [
    {
     "id": "t4",
     "date": "@D-17",
     "title": "Fur matting removed",
     "detail": "Light matting behind the ears. Suggested weekly brushing and a grooming slot before coat thickens.",
     "role": "groomer",
     "staffName": "Ana Reyes"
    },
    {
     "id": "t5",
     "date": "@D-91",
     "title": "Vaccination booster",
     "detail": "Triose vaccine given. Next booster due @M+9.",
     "role": "vet",
     "staffName": "Dr. Rafael Alvarez"
    }
   ],
   "docs": [
    {
     "name": "Vaccination record 2026",
     "kind": "Record",
     "date": "@D-91",
     "sizeKb": 336
    },
    {
     "name": "Spay record",
     "kind": "Certificate",
     "date": "@D-898",
     "sizeKb": 210
    }
   ],
   "petCode": "CP-0002PU"
  },
  {
   "id": "p3",
   "name": "Coco",
   "species": "dog",
   "breed": "French Bulldog",
   "sex": "Female",
   "birthDate": "@D-1587",
   "weightKg": 11.2,
   "microchip": "PH-3355-90217",
   "photoUrl": "/img/pets/coco.jpg",
   "allergies": [
    "Beef"
   ],
   "allergyFlags": [
    {
     "allergen": "Beef",
     "severity": "mild",
     "note": "Occasional ear scratching after beef treats; beef-free diet recommended."
    }
   ],
   "chronicConditions": [],
   "visits": [
    {
     "id": "vn-p3-1",
     "date": "@D-38",
     "vet": "Dr. Rafael Alvarez",
     "subjective": "Owner reports itchy ears after treats over the weekend; appetite and energy normal.",
     "objective": "Weight 11.2 kg. Mild redness in both ear canals, no discharge or odour.",
     "assessment": "Mild otitis externa, likely food-related. No infection signs.",
     "plan": "Ear cleaning twice weekly for a month; switch to a beef-free diet and recheck in 4 weeks.",
     "dischargeInstructions": "Clean the ears gently twice a week and keep her off beef treats. Call us if the scratching gets worse.",
     "consentSigned": true
    },
    {
     "id": "vn-p3-2",
     "date": "@D-179",
     "vet": "Dr. Rafael Alvarez",
     "subjective": "Annual checkup; owner says Coco snores loudly but breathes fine on walks.",
     "objective": "Weight 11.0 kg. Heart and lungs clear. Nares slightly stenotic, typical for the breed.",
     "assessment": "Healthy adult French Bulldog. Mild brachycephalic traits, no intervention needed.",
     "plan": "Continue routine preventive care. Keep walks short in hot weather.",
     "dischargeInstructions": "Avoid midday heat and keep her at a healthy weight — it helps her breathing most.",
     "consentSigned": true
    }
   ],
   "vaccinations": [
    {
     "id": "vx-p3-1",
     "name": "Rabies",
     "dateGiven": "@D-250",
     "dueDate": "@D+115"
    },
    {
     "id": "vx-p3-2",
     "name": "DHPP",
     "dateGiven": "@D-250",
     "dueDate": "@D+115"
    },
    {
     "id": "vx-p3-3",
     "name": "Bordetella",
     "dateGiven": "@D-74",
     "dueDate": "@D+110"
    }
   ],
   "labResults": [
    {
     "id": "lb-p3-1",
     "name": "Ear cytology",
     "date": "@D-38",
     "result": "No bacteria or yeast overgrowth; consistent with allergy, not infection.",
     "flag": "normal"
    }
   ],
   "prescriptions": [
    {
     "id": "rx-p3-1",
     "medication": "Ear cleaning solution",
     "dosage": "Twice weekly",
     "instructions": "Fill the ear canal, massage the base, let her shake, then wipe clean.",
     "date": "@D-38"
    }
   ],
   "weightHistory": [
    {
     "date": "@D-200",
     "kg": 10.9
    },
    {
     "date": "@D-139",
     "kg": 11
    },
    {
     "date": "@D-38",
     "kg": 11.2
    }
   ],
   "vitals": [
    {
     "label": "Weight",
     "value": "11.2",
     "unit": "kg",
     "icon": "scale"
    },
    {
     "label": "Temperature",
     "value": "38.6",
     "unit": "°C",
     "icon": "fire"
    },
    {
     "label": "Heart rate",
     "value": "96",
     "unit": "bpm",
     "icon": "heartPulse"
    },
    {
     "label": "Weight trend",
     "value": "+0.2",
     "unit": "kg",
     "icon": "arrowUp"
    }
   ],
   "timeline": [
    {
     "id": "t-p3-1",
     "date": "@D-38",
     "title": "Itchy ears examined",
     "detail": "Mild redness, no infection. Ear cleaning routine started; beef-free diet recommended.",
     "role": "vet",
     "staffName": "Dr. Rafael Alvarez"
    },
    {
     "id": "t-p3-2",
     "date": "@D-179",
     "title": "Annual health check",
     "detail": "Healthy adult. Keep walks short in heat; weight steady.",
     "role": "vet",
     "staffName": "Dr. Rafael Alvarez"
    }
   ],
   "docs": [
    {
     "name": "Vaccination record 2026",
     "kind": "Record",
     "date": "@D-250",
     "sizeKb": 298
    },
    {
     "name": "Ear cytology report",
     "kind": "Report",
     "date": "@D-38",
     "sizeKb": 176
    }
   ],
   "petCode": "CP-0002PV"
  },
  {
   "id": "p4",
   "name": "Luna",
   "species": "cat",
   "breed": "Siamese",
   "sex": "Female",
   "birthDate": "@D-1783",
   "weightKg": 3.8,
   "microchip": "PH-7712-33490",
   "photoUrl": "/img/pets/luna.jpg",
   "allergies": [],
   "allergyFlags": [],
   "chronicConditions": [],
   "visits": [
    {
     "id": "vn-p4-1",
     "date": "@D-16",
     "vet": "Dr. Rafael Alvarez",
     "subjective": "Owner noticed bad breath and some drooling while eating dry food.",
     "objective": "Weight 3.8 kg. Moderate tartar on upper molars; gums mildly inflamed, no loose teeth.",
     "assessment": "Grade 2 dental disease. Otherwise healthy adult cat.",
     "plan": "Dental cleaning booked for next month. Start dental water additive and switch to dental kibble.",
     "dischargeInstructions": "Use the water additive daily and watch her eating — call us if she paws at her mouth or drops food.",
     "consentSigned": true
    },
    {
     "id": "vn-p4-2",
     "date": "@D-153",
     "vet": "Miguel Cruz",
     "subjective": "Scheduled triose booster; owner says Luna is playful and eating well.",
     "objective": "Weight 3.7 kg. Temperature 38.7 °C. No injection-site reaction.",
     "assessment": "Healthy adult cat. Booster given.",
     "plan": "Next booster due @M+7.",
     "dischargeInstructions": "Watch the injection spot for swelling for 48 hours.",
     "consentSigned": true
    }
   ],
   "vaccinations": [
    {
     "id": "vx-p4-1",
     "name": "Feline Triose",
     "dateGiven": "@D-153",
     "dueDate": "@D+212"
    },
    {
     "id": "vx-p4-2",
     "name": "Rabies",
     "dateGiven": "@D-321",
     "dueDate": "@D+44"
    }
   ],
   "labResults": [
    {
     "id": "lb-p4-1",
     "name": "Dental X-ray",
     "date": "@D-16",
     "result": "No root resorption or abscess; cleaning recommended within 6 weeks.",
     "flag": "normal"
    }
   ],
   "prescriptions": [
    {
     "id": "rx-p4-1",
     "medication": "Dental water additive",
     "dosage": "Daily in drinking water",
     "instructions": "Add the measured dose to fresh water each morning.",
     "date": "@D-16"
    }
   ],
   "weightHistory": [
    {
     "date": "@D-231",
     "kg": 3.6
    },
    {
     "date": "@D-153",
     "kg": 3.7
    },
    {
     "date": "@D-16",
     "kg": 3.8
    }
   ],
   "vitals": [
    {
     "label": "Weight",
     "value": "3.8",
     "unit": "kg",
     "icon": "scale"
    },
    {
     "label": "Temperature",
     "value": "38.9",
     "unit": "°C",
     "icon": "fire"
    },
    {
     "label": "Heart rate",
     "value": "168",
     "unit": "bpm",
     "icon": "heartPulse"
    },
    {
     "label": "Weight trend",
     "value": "+0.1",
     "unit": "kg",
     "icon": "arrowUp"
    }
   ],
   "timeline": [
    {
     "id": "t-p4-1",
     "date": "@D-16",
     "title": "Dental check",
     "detail": "Grade 2 dental disease; cleaning booked. Water additive started.",
     "role": "vet",
     "staffName": "Dr. Rafael Alvarez"
    },
    {
     "id": "t-p4-2",
     "date": "@D-153",
     "title": "Vaccination booster",
     "detail": "Triose booster given. Next due @M+7.",
     "role": "vetAssistant",
     "staffName": "Miguel Cruz"
    }
   ],
   "docs": [
    {
     "name": "Vaccination record 2026",
     "kind": "Record",
     "date": "@D-153",
     "sizeKb": 312
    },
    {
     "name": "Dental X-ray report",
     "kind": "Report",
     "date": "@D-16",
     "sizeKb": 244
    }
   ],
   "petCode": "CP-0002PW"
  },
  {
   "id": "p5",
   "name": "Pepper",
   "species": "dog",
   "breed": "Beagle",
   "sex": "Male",
   "birthDate": "@D-2415",
   "weightKg": 13.6,
   "microchip": "PH-5501-77823",
   "photoUrl": "/img/pets/pepper.jpg",
   "allergies": [],
   "allergyFlags": [],
   "chronicConditions": [
    "Mild hip stiffness — joint supplement support"
   ],
   "visits": [
    {
     "id": "vn-p5-1",
     "date": "@D-34",
     "vet": "Dr. Rafael Alvarez",
     "subjective": "Owner reports stiffness getting up in the mornings; improves after a short walk.",
     "objective": "Weight 13.6 kg. Mild resistance on hip extension; gait normal once warmed up.",
     "assessment": "Early hip stiffness, age-related. Otherwise healthy senior beagle.",
     "plan": "Start joint supplement chews daily; keep weight steady; recheck in 3 months.",
     "dischargeInstructions": "Give the joint chews with dinner and keep his walks regular — movement helps more than rest.",
     "consentSigned": true
    },
    {
     "id": "vn-p5-2",
     "date": "@D-139",
     "vet": "Miguel Cruz",
     "subjective": "Annual exam; owner says Pepper follows every scent on walks as usual.",
     "objective": "Weight 13.4 kg. Coat glossy, teeth clean, heart and lungs clear.",
     "assessment": "Healthy adult dog.",
     "plan": "Routine preventive care. Watch the weight — beagles gain easily.",
     "dischargeInstructions": "Measure his food and go easy on table scraps.",
     "consentSigned": true
    }
   ],
   "vaccinations": [
    {
     "id": "vx-p5-1",
     "name": "Rabies",
     "dateGiven": "@D-217",
     "dueDate": "@D+148"
    },
    {
     "id": "vx-p5-2",
     "name": "Leptospirosis",
     "dateGiven": "@D-217",
     "dueDate": "@D+148"
    }
   ],
   "labResults": [
    {
     "id": "lb-p5-1",
     "name": "CBC blood panel",
     "date": "@D-34",
     "result": "All values within range.",
     "flag": "normal"
    }
   ],
   "prescriptions": [
    {
     "id": "rx-p5-1",
     "medication": "Glucosamine joint chews",
     "dosage": "1 chew daily",
     "instructions": "Give with dinner, ongoing.",
     "date": "@D-34"
    }
   ],
   "weightHistory": [
    {
     "date": "@D-231",
     "kg": 13.2
    },
    {
     "date": "@D-139",
     "kg": 13.4
    },
    {
     "date": "@D-34",
     "kg": 13.6
    }
   ],
   "vitals": [
    {
     "label": "Weight",
     "value": "13.6",
     "unit": "kg",
     "icon": "scale"
    },
    {
     "label": "Temperature",
     "value": "38.5",
     "unit": "°C",
     "icon": "fire"
    },
    {
     "label": "Heart rate",
     "value": "92",
     "unit": "bpm",
     "icon": "heartPulse"
    },
    {
     "label": "Weight trend",
     "value": "+0.2",
     "unit": "kg",
     "icon": "arrowUp"
    }
   ],
   "timeline": [
    {
     "id": "t-p5-1",
     "date": "@D-34",
     "title": "Hip stiffness examined",
     "detail": "Early age-related stiffness; joint chews started.",
     "role": "vet",
     "staffName": "Dr. Rafael Alvarez"
    },
    {
     "id": "t-p5-2",
     "date": "@D-139",
     "title": "Annual health check",
     "detail": "Healthy adult. Watch the weight — beagles gain easily.",
     "role": "vetAssistant",
     "staffName": "Miguel Cruz"
    }
   ],
   "docs": [
    {
     "name": "Vaccination record 2026",
     "kind": "Record",
     "date": "@D-217",
     "sizeKb": 305
    },
    {
     "name": "Health plan summary",
     "kind": "PDF",
     "date": "@D-34",
     "sizeKb": 188
    }
   ],
   "petCode": "CP-0002PX"
  },
  {
   "id": "p6",
   "name": "Milo",
   "species": "cat",
   "breed": "Domestic Shorthair (tabby)",
   "sex": "Male",
   "birthDate": "@D-240",
   "weightKg": 2.9,
   "microchip": "PH-8823-11945",
   "photoUrl": "/img/pets/milo.jpg",
   "allergies": [],
   "allergyFlags": [],
   "chronicConditions": [],
   "visits": [
    {
     "id": "vn-p6-1",
     "date": "@D-13",
     "vet": "Dr. Rafael Alvarez",
     "subjective": "Kitten wellness visit; owner says Milo eats enthusiastically and plays constantly.",
     "objective": "Weight 2.9 kg. Bright, alert, hydrated. Coat clean, no parasites seen.",
     "assessment": "Healthy growing kitten. Rabies booster given.",
     "plan": "Neuter consult at 6 months. Continue kitten food until 12 months.",
     "dischargeInstructions": "Keep him indoors until the vaccines settle in, and bring him back if his appetite drops.",
     "consentSigned": true
    },
    {
     "id": "vn-p6-2",
     "date": "@D-67",
     "vet": "Miguel Cruz",
     "subjective": "Second kitten vaccination; owner reports normal energy and litter habits.",
     "objective": "Weight 2.3 kg. Temperature 38.8 °C. No injection-site reaction.",
     "assessment": "Healthy kitten. Triose given.",
     "plan": "Final kitten booster and rabies in October.",
     "dischargeInstructions": "Watch the injection spot for swelling for 48 hours.",
     "consentSigned": true
    }
   ],
   "vaccinations": [
    {
     "id": "vx-p6-1",
     "name": "Feline Triose",
     "dateGiven": "@D-67",
     "dueDate": "@D+298"
    },
    {
     "id": "vx-p6-2",
     "name": "Rabies",
     "dateGiven": "@D-13",
     "dueDate": "@D+352"
    }
   ],
   "labResults": [
    {
     "id": "lb-p6-1",
     "name": "FIV/FeLV screen",
     "date": "@D-67",
     "result": "Negative for both FIV and FeLV.",
     "flag": "normal"
    }
   ],
   "prescriptions": [],
   "weightHistory": [
    {
     "date": "@D-139",
     "kg": 1.8
    },
    {
     "date": "@D-67",
     "kg": 2.3
    },
    {
     "date": "@D-13",
     "kg": 2.9
    }
   ],
   "vitals": [
    {
     "label": "Weight",
     "value": "2.9",
     "unit": "kg",
     "icon": "scale"
    },
    {
     "label": "Temperature",
     "value": "38.8",
     "unit": "°C",
     "icon": "fire"
    },
    {
     "label": "Heart rate",
     "value": "184",
     "unit": "bpm",
     "icon": "heartPulse"
    },
    {
     "label": "Weight trend",
     "value": "+0.6",
     "unit": "kg",
     "icon": "arrowUp"
    }
   ],
   "timeline": [
    {
     "id": "t-p6-1",
     "date": "@D-13",
     "title": "Kitten wellness visit",
     "detail": "Healthy and growing fast. Rabies booster given; neuter consult at 6 months.",
     "role": "vet",
     "staffName": "Dr. Rafael Alvarez"
    },
    {
     "id": "t-p6-2",
     "date": "@D-67",
     "title": "Second kitten vaccination",
     "detail": "Triose given. Final booster due in October.",
     "role": "vetAssistant",
     "staffName": "Miguel Cruz"
    }
   ],
   "docs": [
    {
     "name": "Vaccination record 2026",
     "kind": "Record",
     "date": "@D-13",
     "sizeKb": 264
    },
    {
     "name": "Kitten care plan",
     "kind": "PDF",
     "date": "@D-13",
     "sizeKb": 192
    }
   ],
   "petCode": "CP-0002PY"
  }
 ],
 "staff": [
  {
   "id": "s1",
   "name": "Dr. Rafael Alvarez",
   "role": "vet",
   "initials": "RA",
   "photoUrl": "/img/users/rafael-alvarez.jpg",
   "focus": "Internal medicine, dermatology",
   "years": 14,
   "bio": "Veterinarian with 14 years in internal medicine and dermatology. Calm, thorough, and straight with you — he explains what he sees, what it could mean, and what to do next.",
   "contact": "+63 917 555 0142"
  },
  {
   "id": "s2",
   "name": "Miguel Cruz",
   "role": "vetAssistant",
   "initials": "MC",
   "photoUrl": "/img/users/miguel-cruz.jpg",
   "focus": "Vaccinations, microchipping, client care",
   "years": 6,
   "bio": "Vet assistant who runs this inbox. Vaccinations, microchipping, scheduling — and he loops in Dr. Alvarez or Ana the moment a question needs them.",
   "contact": "+63 917 555 0143"
  },
  {
   "id": "s3",
   "name": "Ana Reyes",
   "role": "groomer",
   "initials": "AR",
   "photoUrl": "/img/users/ana-reyes.jpg",
   "focus": "Breed-standard cuts, desensitising",
   "years": 9,
   "bio": "Groomer specialising in breed-standard cuts and gentle desensitising for nervous pets. Baths, cuts, nails, ears — done patiently, at your pet’s pace.",
   "contact": "+63 917 555 0144"
  }
 ],
 "services": [
  {
   "id": "sv1",
   "name": "Vet Consultation",
   "durationMinutes": 30,
   "price": 850,
   "role": "vet"
  },
  {
   "id": "sv2",
   "name": "Vaccination",
   "durationMinutes": 20,
   "price": 700,
   "role": "vetAssistant"
  },
  {
   "id": "sv3",
   "name": "Health Checkup",
   "durationMinutes": 30,
   "price": 650,
   "role": "vet"
  },
  {
   "id": "sv4",
   "name": "Full Grooming",
   "durationMinutes": 120,
   "price": 1450,
   "role": "groomer"
  },
  {
   "id": "sv5",
   "name": "Bath & Brush",
   "durationMinutes": 60,
   "price": 750,
   "role": "groomer"
  },
  {
   "id": "sv6",
   "name": "Nail Trim & Ears",
   "durationMinutes": 20,
   "price": 350,
   "role": "groomer"
  },
  {
   "id": "sv7",
   "name": "Microchipping",
   "durationMinutes": 15,
   "price": 1200,
   "role": "vetAssistant"
  }
 ],
 "triageQueue": [
  {
   "id": "tc1",
   "petId": "p1",
   "summary": "Limping on the front-left paw since yesterday morning; no swelling seen.",
   "urgency": "high",
   "recommendation": "Book a visit at the clinic — a vet should take a look.",
   "route": "book",
   "createdAt": "@D-5T08:12:00",
   "reviewStatus": "new"
  },
  {
   "id": "tc2",
   "petId": "p2",
   "summary": "Eating less than usual for two days; still drinking water and using the litter box.",
   "urgency": "moderate",
   "recommendation": "Chat with the clinic team — they can advise on the next step.",
   "route": "chat",
   "createdAt": "@D-6T19:40:00",
   "reviewStatus": "new"
  },
  {
   "id": "tc3",
   "petId": "p1",
   "summary": "Mild itching behind the ears; no redness or discharge observed.",
   "urgency": "low",
   "recommendation": "Care for them at home for now — keep an eye on the warning signs.",
   "route": "homeCare",
   "createdAt": "@D-7T15:05:00",
   "reviewStatus": "new"
  },
  {
   "id": "tr-1",
   "petId": "p2",
   "summary": "Vomiting twice this morning; still drinking water, no blood seen.",
   "urgency": "urgent",
   "recommendation": "Urgent — see a vet now. Call the clinic.",
   "route": "emergency",
   "createdAt": "@D-4T07:45:00",
   "reviewStatus": "new"
  },
  {
   "id": "tc-r1",
   "petId": "p1",
   "summary": "Recurring ear scratching, worse at night; no discharge.",
   "urgency": "moderate",
   "recommendation": "Book a visit — a vet should check the ears.",
   "route": "book",
   "createdAt": "@D-46T09:10:00",
   "reviewStatus": "reviewed",
   "verdict": "confirmed",
   "verdictBy": "s1",
   "verdictAt": "@D-46T14:00:00"
  },
  {
   "id": "tc-r2",
   "petId": "p2",
   "summary": "Sneezing fits after playtime; appetite normal.",
   "urgency": "low",
   "recommendation": "Care for them at home for now — watch for worsening.",
   "route": "homeCare",
   "createdAt": "@D-40T16:20:00",
   "reviewStatus": "reviewed",
   "verdict": "confirmed",
   "verdictBy": "s1",
   "verdictAt": "@D-39T09:30:00"
  },
  {
   "id": "tc-r3",
   "petId": "p1",
   "summary": "Lethargic after a long walk; recovered within an hour.",
   "urgency": "moderate",
   "recommendation": "Chat with the clinic team — they can advise on the next step.",
   "route": "chat",
   "createdAt": "@D-33T18:40:00",
   "reviewStatus": "reviewed",
   "verdict": "adjusted",
   "verdictBy": "s1",
   "verdictAt": "@D-32T10:15:00",
   "verdictNote": "Bumped to a booked visit — senior dog, better safe."
  },
  {
   "id": "tc-r4",
   "petId": "p2",
   "summary": "Loose stool once this morning; otherwise bright and eating.",
   "urgency": "low",
   "recommendation": "Care for them at home for now — watch for worsening.",
   "route": "homeCare",
   "createdAt": "@D-27T08:05:00",
   "reviewStatus": "reviewed",
   "verdict": "confirmed",
   "verdictBy": "s1",
   "verdictAt": "@D-27T12:45:00"
  },
  {
   "id": "tc-r5",
   "petId": "p1",
   "summary": "Drinking noticeably more water over the past week.",
   "urgency": "moderate",
   "recommendation": "Book a visit at the clinic — a vet should take a look.",
   "route": "book",
   "createdAt": "@D-19T11:30:00",
   "reviewStatus": "reviewed",
   "verdict": "confirmed",
   "verdictBy": "s1",
   "verdictAt": "@D-19T15:20:00"
  },
  {
   "id": "tc-r6",
   "petId": "p2",
   "summary": "Red eye, mild tearing; no pawing at the face.",
   "urgency": "high",
   "recommendation": "Urgent — see a vet now. Call the clinic.",
   "route": "emergency",
   "createdAt": "@D-13T07:55:00",
   "reviewStatus": "reviewed",
   "verdict": "adjusted",
   "verdictBy": "s1",
   "verdictAt": "@D-13T08:30:00",
   "verdictNote": "Downgraded to book-a-visit — photos showed mild conjunctivitis only."
  },
  {
   "id": "tc-r7",
   "petId": "p1",
   "summary": "Skipped breakfast two days in a row; dinner eaten normally.",
   "urgency": "moderate",
   "recommendation": "Chat with the clinic team — they can advise on the next step.",
   "route": "chat",
   "createdAt": "@D-10T10:25:00",
   "reviewStatus": "reviewed",
   "verdict": "confirmed",
   "verdictBy": "s1",
   "verdictAt": "@D-10T13:10:00"
  },
  {
   "id": "tc-r8",
   "petId": "p2",
   "summary": "Hairball episodes more frequent than usual this month.",
   "urgency": "low",
   "recommendation": "Care for them at home for now — watch for worsening.",
   "route": "homeCare",
   "createdAt": "@D-8T19:15:00",
   "reviewStatus": "reviewed",
   "verdict": "confirmed",
   "verdictBy": "s1",
   "verdictAt": "@D-7T09:00:00"
  }
 ],
 "threads": [
  {
   "id": "th_clinic",
   "title": "Clinic team",
   "subtitle": "Miguel, Ana and Dr. Alvarez",
   "badge": "Usually replies in ~10 min",
   "unread": true,
   "lastMessage": {
    "id": "m4",
    "threadId": "th_clinic",
    "author": "vetAssistant",
    "kind": "text",
    "text": "Thanks! Also — do you have the oatmeal shampoo back in stock yet?",
    "at": "@D-5T09:02:00",
    "sentByMe": true
   }
  },
  {
   "id": "th_ai",
   "title": "CarePaws AI",
   "subtitle": "Always available · pet-care questions",
   "badge": "AI",
   "unread": false,
   "lastMessage": {
    "id": "m5",
    "threadId": "th_ai",
    "author": "ai",
    "kind": "text",
    "text": "Hi! Ask me anything about everyday pet care — feeding, grooming, vaccines.",
    "at": "@D-6T20:05:00",
    "sentByMe": false
   }
  }
 ],
 "threadMessages": [
  {
   "id": "m1",
   "threadId": "th_clinic",
   "author": "vetAssistant",
   "kind": "text",
   "text": "Hi, quick question — Mochi has her grooming slot on Tuesday at 9:00 AM. Is the intake note about the matting behind her ears still current?",
   "at": "@D-5T08:14:00",
   "sentByMe": true
  },
  {
   "id": "m2",
   "threadId": "th_clinic",
   "author": "ai",
   "kind": "triageHandoff",
   "petId": "p1",
   "text": "Health check for Biscuit (Golden Retriever): limping on the front-left paw since yesterday morning. Needs a visit.",
   "at": "@D-5T08:20:00",
   "sentByMe": false
  },
  {
   "id": "m3",
   "threadId": "th_clinic",
   "author": "vetAssistant",
   "kind": "text",
   "text": "Got Biscuit’s health check — I’ll review the chart and reply here with a recommendation.",
   "at": "@D-5T08:31:00",
   "sentByMe": false
  },
  {
   "id": "m4",
   "threadId": "th_clinic",
   "author": "vetAssistant",
   "kind": "text",
   "text": "Thanks! Also — do you have the oatmeal shampoo back in stock yet?",
   "at": "@D-5T09:02:00",
   "sentByMe": true
  },
  {
   "id": "m5",
   "threadId": "th_ai",
   "author": "ai",
   "kind": "text",
   "text": "Hi! Ask me anything about everyday pet care — feeding, grooming, vaccines.",
   "at": "@D-6T20:05:00",
   "sentByMe": false
  }
 ],
 "products": [
  {
   "id": "pr1",
   "name": "Grass-fed Lamb & Oat Adult Dog Food",
   "price": 1240,
   "stock": 18,
   "restricted": false,
   "need": "Food",
   "category": "food"
  },
  {
   "id": "pr2",
   "name": "Salmon & Sweet Potato Kitten Food",
   "price": 285,
   "stock": 40,
   "restricted": false,
   "need": "Food",
   "category": "food"
  },
  {
   "id": "pr3",
   "name": "Freeze-dried Chicken Treats",
   "price": 320,
   "stock": 24,
   "restricted": false,
   "need": "Food",
   "category": "food"
  },
  {
   "id": "pr4",
   "name": "Oatmeal & Honey Pet Shampoo",
   "price": 390,
   "stock": 0,
   "restricted": false,
   "need": "Grooming",
   "category": "shampoo & grooming"
  },
  {
   "id": "pr5",
   "name": "Claw & Whisker Grooming Clippers",
   "price": 2190,
   "stock": 6,
   "restricted": false,
   "need": "Grooming",
   "category": "shampoo & grooming"
  },
  {
   "id": "pr6",
   "name": "Flea & Tick Spot-On (3 doses)",
   "price": 1150,
   "stock": 9,
   "restricted": true,
   "need": "Medicine",
   "category": "flea & tick"
  },
  {
   "id": "pr7",
   "name": "Rope Knot Chew Toy",
   "price": 295,
   "stock": 31,
   "restricted": false,
   "need": "Toys",
   "category": "toys"
  },
  {
   "id": "pr8",
   "name": "Reflective Walking Harness",
   "price": 760,
   "stock": 12,
   "restricted": false,
   "need": "Accessories",
   "category": "toys"
  },
  {
   "id": "pr9",
   "name": "Canine Rabies Vaccine (single dose)",
   "price": 850,
   "stock": 15,
   "restricted": true,
   "need": "Medicine",
   "category": "vaccines"
  },
  {
   "id": "pr10",
   "name": "Glucosamine Joint Chews (60 ct)",
   "price": 640,
   "stock": 22,
   "restricted": false,
   "need": "Medicine",
   "category": "vitamins & supplements"
  },
  {
   "id": "pr11",
   "name": "Gentle Ear & Eye Cleansing Drops",
   "price": 420,
   "stock": 11,
   "restricted": false,
   "need": "Medicine",
   "category": "ear & eye care"
  },
  {
   "id": "pr12",
   "name": "Mint Dental Chew Sticks (7-pack)",
   "price": 380,
   "stock": 27,
   "restricted": false,
   "need": "Grooming",
   "category": "dental"
  },
  {
   "id": "pr13",
   "name": "Flea & Tick Collar (Large)",
   "price": 980,
   "stock": 14,
   "restricted": false,
   "need": "Medicine",
   "category": "flea & tick"
  },
  {
   "id": "pr14",
   "name": "Calming Oatmeal Shampoo Bar",
   "price": 290,
   "stock": 19,
   "restricted": false,
   "need": "Grooming",
   "category": "shampoo & grooming"
  }
 ],
 "orders": [
  {
   "id": "o1",
   "placedAt": "@D-12T14:12:00",
   "lines": [
    {
     "productId": "pr3",
     "qty": 2,
     "unitPrice": 320
    },
    {
     "productId": "pr2",
     "qty": 3,
     "unitPrice": 285
    }
   ],
   "status": "paid",
   "pickupCode": "PC-4820",
   "method": "GCash"
  },
  {
   "id": "o2",
   "placedAt": "@D-4T10:05:00",
   "lines": [
    {
     "productId": "pr1",
     "qty": 1,
     "unitPrice": 1240
    }
   ],
   "status": "paid",
   "pickupCode": "PC-9102",
   "method": "GCash"
  }
 ],
 "availability": [
  {
   "staffId": "s1",
   "days": [
    {
     "day": 0,
     "enabled": true,
     "blocks": [
      {
       "start": "09:00",
       "end": "18:00"
      }
     ]
    },
    {
     "day": 1,
     "enabled": true,
     "blocks": [
      {
       "start": "09:00",
       "end": "18:00"
      }
     ]
    },
    {
     "day": 2,
     "enabled": true,
     "blocks": [
      {
       "start": "09:00",
       "end": "18:00"
      }
     ]
    },
    {
     "day": 3,
     "enabled": true,
     "blocks": [
      {
       "start": "09:00",
       "end": "18:00"
      }
     ]
    },
    {
     "day": 4,
     "enabled": true,
     "blocks": [
      {
       "start": "09:00",
       "end": "18:00"
      }
     ]
    },
    {
     "day": 5,
     "enabled": true,
     "blocks": [
      {
       "start": "09:00",
       "end": "18:00"
      }
     ]
    },
    {
     "day": 6,
     "enabled": false,
     "blocks": []
    }
   ]
  },
  {
   "staffId": "s2",
   "days": [
    {
     "day": 0,
     "enabled": true,
     "blocks": [
      {
       "start": "09:00",
       "end": "18:00"
      }
     ]
    },
    {
     "day": 1,
     "enabled": true,
     "blocks": [
      {
       "start": "09:00",
       "end": "18:00"
      }
     ]
    },
    {
     "day": 2,
     "enabled": true,
     "blocks": [
      {
       "start": "09:00",
       "end": "18:00"
      }
     ]
    },
    {
     "day": 3,
     "enabled": true,
     "blocks": [
      {
       "start": "09:00",
       "end": "18:00"
      }
     ]
    },
    {
     "day": 4,
     "enabled": true,
     "blocks": [
      {
       "start": "09:00",
       "end": "18:00"
      }
     ]
    },
    {
     "day": 5,
     "enabled": true,
     "blocks": [
      {
       "start": "09:00",
       "end": "18:00"
      }
     ]
    },
    {
     "day": 6,
     "enabled": false,
     "blocks": []
    }
   ]
  },
  {
   "staffId": "s3",
   "days": [
    {
     "day": 0,
     "enabled": false,
     "blocks": []
    },
    {
     "day": 1,
     "enabled": true,
     "blocks": [
      {
       "start": "09:00",
       "end": "17:00"
      }
     ]
    },
    {
     "day": 2,
     "enabled": true,
     "blocks": [
      {
       "start": "09:00",
       "end": "17:00"
      }
     ]
    },
    {
     "day": 3,
     "enabled": true,
     "blocks": [
      {
       "start": "09:00",
       "end": "17:00"
      }
     ]
    },
    {
     "day": 4,
     "enabled": true,
     "blocks": [
      {
       "start": "09:00",
       "end": "17:00"
      }
     ]
    },
    {
     "day": 5,
     "enabled": true,
     "blocks": [
      {
       "start": "09:00",
       "end": "17:00"
      }
     ]
    },
    {
     "day": 6,
     "enabled": false,
     "blocks": []
    }
   ]
  }
 ],
 "settings": {
  "notifications": {
   "bookingRequests": true,
   "triageAlerts": true,
   "pickupReady": true
  },
  "clinic": {
   "name": "CarePaws Veterinary Clinic",
   "phone": "+63 2 8712 4409",
   "address": "Unit 12, Greenhills Shopping Centre, Shaw Blvd",
   "hours": "Mon–Sat, 9:00 AM – 6:00 PM"
  },
  "booking": {
   "slotMinutes": 30,
   "reminderLeadHours": 24
  },
  "appearance": "system"
 },
 "auditLog": [
  {
   "id": "au01",
   "at": "@D-2T09:04:00",
   "actor": "Joanne",
   "action": "Signed in",
   "target": "Admin workspace",
   "detail": "Signed in as Admin."
  },
  {
   "id": "au02",
   "at": "@D-2T09:20:00",
   "actor": "Miguel Cruz",
   "action": "Confirmed booking",
   "target": "Biscuit · Vet Consultation",
   "detail": "Request ap-conf-1 confirmed."
  },
  {
   "id": "au03",
   "at": "@D-2T10:02:00",
   "actor": "Dr. Rafael Alvarez",
   "action": "Reviewed triage",
   "target": "tc3 · Mild itching",
   "detail": "Verdict: confirmed, home care."
  },
  {
   "id": "au04",
   "at": "@D-2T11:15:00",
   "actor": "Ana Reyes",
   "action": "Advanced order",
   "target": "o1 · PC-4820",
   "detail": "paid → preparing."
  },
  {
   "id": "au05",
   "at": "@D-2T13:40:00",
   "actor": "Joanne",
   "action": "Sent announcement",
   "target": "an3 · Flu-season reminder",
   "detail": "Sent to all app users."
  },
  {
   "id": "au06",
   "at": "@D-2T14:55:00",
   "actor": "Miguel Cruz",
   "action": "Replied to thread",
   "target": "Clinic team",
   "detail": "Quick reply sent."
  },
  {
   "id": "au07",
   "at": "@D-2T16:10:00",
   "actor": "Dr. Rafael Alvarez",
   "action": "Overrode urgency",
   "target": "tc2 · Reduced appetite",
   "detail": "moderate → high. Eating less than usual for two days."
  },
  {
   "id": "au08",
   "at": "@D-1T08:30:00",
   "actor": "Joanne",
   "action": "Saved announcement draft",
   "target": "an1 · Holiday hours",
   "detail": "Draft created."
  },
  {
   "id": "au09",
   "at": "@D-1T09:12:00",
   "actor": "Miguel Cruz",
   "action": "Rescheduled booking",
   "target": "ap-req-3 · Bath & Brush",
   "detail": "Moved to @D+0 14:00."
  },
  {
   "id": "au10",
   "at": "@D-1T10:25:00",
   "actor": "Ana Reyes",
   "action": "Completed grooming",
   "target": "a4 · Nail Trim & Ears",
   "detail": "Mochi — nails and ears done."
  },
  {
   "id": "au11",
   "at": "@D-1T11:03:00",
   "actor": "Joanne",
   "action": "Updated clinic profile",
   "target": "Settings",
   "detail": "Phone number updated."
  },
  {
   "id": "au12",
   "at": "@D-1T13:22:00",
   "actor": "Dr. Rafael Alvarez",
   "action": "Signed off product",
   "target": "Flea & Tick Spot-On",
   "detail": "Restricted product released."
  },
  {
   "id": "au13",
   "at": "@D-1T15:47:00",
   "actor": "Miguel Cruz",
   "action": "Declined booking",
   "target": "ap-req-2 · Vet Consultation",
   "detail": "Duplicate request — owner rebooked by phone."
  },
  {
   "id": "au14",
   "at": "@D-1T16:30:00",
   "actor": "Joanne",
   "action": "Scheduled announcement",
   "target": "an2 · Grooming slots open",
   "detail": "Scheduled for @D+1 08:00."
  },
  {
   "id": "au15",
   "at": "@D+0T08:15:00",
   "actor": "Miguel Cruz",
   "action": "Checked availability",
   "target": "Ana Reyes",
   "detail": "Viewed weekly hours."
  },
  {
   "id": "au16",
   "at": "@D+0T09:00:00",
   "actor": "Dr. Rafael Alvarez",
   "action": "Reviewed triage",
   "target": "tr-1 · Vomiting",
   "detail": "Verdict: confirmed, emergency route."
  },
  {
   "id": "au17",
   "at": "@D+0T09:35:00",
   "actor": "Ana Reyes",
   "action": "Advanced order",
   "target": "o2 · PC-9102",
   "detail": "paid → preparing."
  },
  {
   "id": "au18",
   "at": "@D+0T10:20:00",
   "actor": "Joanne",
   "action": "Updated booking prefs",
   "target": "Settings",
   "detail": "Reminder lead time 24h."
  },
  {
   "id": "au19",
   "at": "@D+0T11:05:00",
   "actor": "Miguel Cruz",
   "action": "Assigned thread",
   "target": "Clinic team",
   "detail": "Assigned to Ana Reyes."
  },
  {
   "id": "au20",
   "at": "@D+0T11:40:00",
   "actor": "Joanne",
   "action": "Viewed audit log",
   "target": "Admin workspace",
   "detail": "Opened activity log."
  }
 ],
 "announcements": [
  {
   "id": "an1",
   "title": "Holiday hours for next week",
   "body": "The clinic will close early at 3:00 PM on Friday for the long weekend. Grooming slots that day move to Thursday — reply here and we will rebook you.",
   "audience": "all",
   "status": "draft",
   "createdAt": "@D-1T08:30:00"
  },
  {
   "id": "an2",
   "title": "New grooming slots open",
   "body": "Ana has opened extra grooming slots for next week, including Saturday morning. Book from the app — they go fast.",
   "audience": "app-users",
   "status": "scheduled",
   "createdAt": "@D-1T16:30:00",
   "scheduledFor": "@D+1T08:00:00"
  },
  {
   "id": "an3",
   "title": "Flu-season reminder",
   "body": "Flu season is here — keep vaccinations up to date, especially for senior pets and puppies. Ask us about boosters at your next visit.",
   "audience": "all",
   "status": "sent",
   "createdAt": "@D-2T13:40:00",
   "sentAt": "@D-2T13:40:00",
   "audienceCount": 1284
  }
 ],
 "notifications": [
  {
   "id": "n1",
   "kind": "booking",
   "title": "Booking request needs a decision",
   "body": "Biscuit — Vet Consultation, tomorrow 9:30 AM. The owner noted limping on the front-left paw.",
   "at": "@D+0T09:12:00",
   "read": false,
   "href": "/bookings"
  },
  {
   "id": "n2",
   "kind": "triage",
   "title": "Urgent triage case awaiting review",
   "body": "Biscuit — limping on the front-left paw since yesterday, high urgency.",
   "at": "@D+0T09:40:00",
   "read": false,
   "href": "/triage",
   "urgent": true
  },
  {
   "id": "n3",
   "kind": "triage",
   "title": "Triage case awaiting review",
   "body": "Mochi — eating less than usual for two days, moderate urgency.",
   "at": "@D+0T08:05:00",
   "read": false,
   "href": "/triage"
  },
  {
   "id": "n4",
   "kind": "inbox",
   "title": "New message from Luna’s owner",
   "body": "“Do you have grooming slots open next Saturday?”",
   "at": "@D+0T10:02:00",
   "read": false,
   "href": "/inbox"
  },
  {
   "id": "n5",
   "kind": "order",
   "title": "Order PC-9102 paid, needs preparation",
   "body": "Grass-fed Lamb & Oat Adult Dog Food × 1 — paid, waiting to be prepared.",
   "at": "@D-1T16:20:00",
   "read": true,
   "href": "/orders"
  },
  {
   "id": "n6",
   "kind": "inventory",
   "title": "Low stock: Flea & Tick Spot-On",
   "body": "9 units left — running low for a restricted product.",
   "at": "@D-1T15:44:00",
   "read": false,
   "href": "/inventory"
  },
  {
   "id": "n7",
   "kind": "reminder",
   "title": "Vaccination reminder due",
   "body": "Mochi’s booster is due this week — the owner hasn’t booked yet.",
   "at": "@D-1T09:00:00",
   "read": false,
   "href": "/reminders",
   "reminderScope": "clinical"
  },
  {
   "id": "n8",
   "kind": "reminder",
   "title": "Grooming reminder due",
   "body": "Luna is due for her Full Groom follow-up — send the reminder template.",
   "at": "@D-1T09:30:00",
   "read": true,
   "href": "/reminders",
   "reminderScope": "grooming"
  },
  {
   "id": "n9",
   "kind": "announcement",
   "title": "Announcement sent: Flu-season reminder",
   "body": "Sent to 1,284 app users on Oct 16.",
   "at": "@D-2T13:40:00",
   "read": true,
   "href": "/announcements"
  },
  {
   "id": "n10",
   "kind": "team",
   "title": "Invite pending: new groomer",
   "body": "The invite sent on Oct 15 hasn’t been accepted yet.",
   "at": "@D+0T08:00:00",
   "read": false,
   "href": "/admin/team"
  }
 ],
 "waitingEntries": [
  {
   "id": "we1",
   "appointmentId": "ap-conf-1",
   "queueNumber": 1,
   "stage": "inRoom",
   "checkedInAt": "@D+0T09:58:00"
  }
 ],
 "waitlist": [
  {
   "id": "wl1",
   "petName": "Luna",
   "contact": "+63 917 555 0322",
   "note": "Saturday morning grooming slot",
   "addedAt": "@D-1T11:20:00",
   "notified": false
  },
  {
   "id": "wl2",
   "petName": "Biscuit",
   "contact": "+63 917 555 0201",
   "note": "Vet consult — fully booked Friday",
   "addedAt": "@D+0T08:05:00",
   "notified": true
  }
 ],
 "owners": [
  {
   "id": "o1",
   "name": "Maria Santos",
   "phone": "+63 917 555 0201",
   "email": "maria.santos@test.com",
   "address": "24 Annapolis St, Greenhills",
   "petIds": [
    "p1"
   ],
   "unlinkedPets": [],
   "joinedAt": "@D-980T10:00:00",
   "visitCount": 12,
   "lifetimeSpend": 9840,
   "noShows": 1
  },
  {
   "id": "o2",
   "name": "Diego Ramos",
   "phone": "+63 917 555 0211",
   "email": "diego.ramos@test.com",
   "address": "8 Missouri St, Greenhills",
   "petIds": [
    "p2"
   ],
   "unlinkedPets": [],
   "joinedAt": "@D-867T10:00:00",
   "visitCount": 8,
   "lifetimeSpend": 7120,
   "noShows": 0
  },
  {
   "id": "o3",
   "name": "Priya Nair",
   "phone": "+63 917 555 0312",
   "email": "priya.nair@test.com",
   "address": "150 Wilson St, Greenhills",
   "petIds": [
    "p3"
   ],
   "unlinkedPets": [],
   "joinedAt": "@D-759T10:00:00",
   "visitCount": 5,
   "lifetimeSpend": 5420,
   "noShows": 2
  },
  {
   "id": "o4",
   "name": "Kevin Tan",
   "phone": "+63 917 555 0322",
   "email": "kevin.tan@test.com",
   "address": "61 Connecticut St, Greenhills",
   "petIds": [
    "p4"
   ],
   "unlinkedPets": [],
   "joinedAt": "@D-715T10:00:00",
   "visitCount": 6,
   "lifetimeSpend": 4980,
   "noShows": 0
  },
  {
   "id": "o5",
   "name": "Rosa Lim",
   "phone": "+63 917 555 0333",
   "email": "rosa.lim@test.com",
   "address": "7 Eisenhower St, Greenhills",
   "petIds": [
    "p5"
   ],
   "unlinkedPets": [],
   "joinedAt": "@D-631T10:00:00",
   "visitCount": 4,
   "lifetimeSpend": 12150,
   "noShows": 1
  },
  {
   "id": "o6",
   "name": "Omar Villanueva",
   "phone": "+63 917 555 0344",
   "email": "omar.villanueva@test.com",
   "address": "33 Club Filipino Ave, Greenhills",
   "petIds": [
    "p6"
   ],
   "unlinkedPets": [],
   "joinedAt": "@D-522T10:00:00",
   "visitCount": 3,
   "lifetimeSpend": 6890,
   "noShows": 0
  }
 ],
 "invoices": [
  {
   "id": "inv1",
   "ownerId": "o1",
   "petName": "Biscuit",
   "visitDate": "@D-2",
   "description": "Health checkup",
   "amount": 650,
   "status": "paid",
   "issuedAt": "@D-2T10:00:00",
   "dueAt": "@D+5T00:00:00",
   "paidAt": "@D-2T10:35:00",
   "method": "cash"
  },
  {
   "id": "inv2",
   "ownerId": "o2",
   "petName": "Mochi",
   "visitDate": "@D-4",
   "description": "Full grooming",
   "amount": 1450,
   "status": "paid",
   "issuedAt": "@D-4T09:00:00",
   "dueAt": "@D+3T00:00:00",
   "paidAt": "@D-4T11:20:00",
   "method": "gcash"
  },
  {
   "id": "inv3",
   "ownerId": "o3",
   "petName": "Coco",
   "visitDate": "@D-7",
   "description": "Dental cleaning",
   "amount": 3800,
   "status": "paid",
   "issuedAt": "@D-7T09:00:00",
   "dueAt": "@D+0T00:00:00",
   "paidAt": "@D-7T13:05:00",
   "method": "card"
  },
  {
   "id": "inv4",
   "ownerId": "o4",
   "petName": "Luna",
   "visitDate": "@D-8",
   "description": "Vaccination + checkup",
   "amount": 1550,
   "status": "paid",
   "issuedAt": "@D-8T09:00:00",
   "dueAt": "@D-1T00:00:00",
   "paidAt": "@D-8T10:12:00",
   "method": "gcash"
  },
  {
   "id": "inv5",
   "ownerId": "o5",
   "petName": "Pepper",
   "visitDate": "@D-9",
   "description": "Surgery deposit",
   "amount": 9000,
   "status": "paid",
   "issuedAt": "@D-9T08:00:00",
   "dueAt": "@D-2T00:00:00",
   "paidAt": "@D-9T08:44:00",
   "method": "gcash"
  },
  {
   "id": "inv6",
   "ownerId": "o6",
   "petName": "Milo",
   "visitDate": "@D-11",
   "description": "Kitten care package",
   "amount": 5400,
   "status": "paid",
   "issuedAt": "@D-11T10:00:00",
   "dueAt": "@D-4T00:00:00",
   "paidAt": "@D-11T11:31:00",
   "method": "card"
  },
  {
   "id": "inv7",
   "ownerId": "o1",
   "petName": "Biscuit",
   "visitDate": "@D-21",
   "description": "Nail trim",
   "amount": 350,
   "status": "paid",
   "issuedAt": "@D-21T15:30:00",
   "dueAt": "@D-14T00:00:00",
   "paidAt": "@D-21T16:02:00",
   "method": "cash"
  },
  {
   "id": "inv8",
   "ownerId": "o2",
   "petName": "Mochi",
   "visitDate": "@D-28",
   "description": "Ear care",
   "amount": 650,
   "status": "paid",
   "issuedAt": "@D-28T09:00:00",
   "dueAt": "@D-21T00:00:00",
   "paidAt": "@D-28T09:48:00",
   "method": "cash"
  },
  {
   "id": "inv9",
   "ownerId": "o1",
   "petName": "Biscuit",
   "visitDate": "@D-36",
   "description": "Joint consult",
   "amount": 2000,
   "status": "paid",
   "issuedAt": "@D-36T10:00:00",
   "dueAt": "@D-29T00:00:00",
   "paidAt": "@D-36T10:29:00",
   "method": "cash"
  },
  {
   "id": "inv10",
   "ownerId": "o4",
   "petName": "Luna",
   "visitDate": "@D-3",
   "description": "Full grooming",
   "amount": 1450,
   "status": "overdue",
   "issuedAt": "@D-3T09:00:00",
   "dueAt": "@D-1T00:00:00"
  },
  {
   "id": "inv11",
   "ownerId": "o6",
   "petName": "Milo",
   "visitDate": "@D+0",
   "description": "Vaccination booster",
   "amount": 1790,
   "status": "unpaid",
   "issuedAt": "@D+0T13:30:00",
   "dueAt": "@D+7T00:00:00"
  }
 ],
 "refunds": [
  {
   "id": "rf1",
   "orderId": "o1",
   "amount": 850,
   "reason": "Damaged bag returned — Grass-fed Lamb & Oat Dog Food",
   "at": "@D-1T15:20:00",
   "by": "Joanne"
  }
 ],
 "reminders": [
  {
   "id": "r1",
   "petId": "p2",
   "type": "vaccine",
   "label": "Rabies booster due",
   "dueAt": "@D-259",
   "createdAt": "@D-1T09:00:00",
   "status": "pending",
   "source": "Rabies"
  },
  {
   "id": "r2",
   "petId": "p1",
   "type": "checkup",
   "label": "Joint checkup follow-up",
   "dueAt": "@D+10",
   "createdAt": "@D-2T10:00:00",
   "status": "pending",
   "source": "Visit note · @D-23"
  }
 ],
 "recurringRules": [
  {
   "id": "rr1",
   "label": "Weekly joint check",
   "petId": "p1",
   "serviceId": "sv3",
   "staffId": "s1",
   "weekday": 2,
   "time": "14:00",
   "frequency": "weekly",
   "status": "active"
  },
  {
   "id": "rr2",
   "label": "Grooming every two weeks",
   "petId": "p2",
   "serviceId": "sv4",
   "staffId": "s3",
   "weekday": 5,
   "time": "10:00",
   "frequency": "biweekly",
   "status": "active"
  },
  {
   "id": "rr3",
   "label": "Weekly nail trim",
   "petId": "p1",
   "serviceId": "sv6",
   "staffId": "s3",
   "weekday": 4,
   "time": "16:00",
   "frequency": "weekly",
   "status": "paused"
  }
 ],
 "productBatches": [
  {
   "id": "b1",
   "productId": "pr2",
   "batchCode": "SF-2407",
   "expiry": "@D-13",
   "qty": 6
  },
  {
   "id": "b2",
   "productId": "pr6",
   "batchCode": "FT-2410",
   "expiry": "@D+12",
   "qty": 9
  },
  {
   "id": "b3",
   "productId": "pr2",
   "batchCode": "SF-2411",
   "expiry": "@D+23",
   "qty": 20
  },
  {
   "id": "b4",
   "productId": "pr4",
   "batchCode": "OS-2408",
   "expiry": "@D+74",
   "qty": 0
  },
  {
   "id": "b5",
   "productId": "pr1",
   "batchCode": "LB-2409",
   "expiry": "@D+148",
   "qty": 18
  },
  {
   "id": "b6",
   "productId": "pr3",
   "batchCode": "CT-2501",
   "expiry": "@D+255",
   "qty": 24
  },
  {
   "id": "b7",
   "productId": "pr8",
   "batchCode": "RH-2502",
   "expiry": "@D+470",
   "qty": 12
  }
 ],
 "suppliers": [
  {
   "id": "sp1",
   "name": "Manila Pet Supply Co.",
   "contact": "Rosa Lim",
   "phone": "+63 917 555 0142",
   "email": "orders@mpetsupply.ph",
   "productIds": [
    "pr1",
    "pr2",
    "pr3"
   ]
  },
  {
   "id": "sp2",
   "name": "GroomPro Distributors",
   "contact": "Daniel Ong",
   "phone": "+63 918 555 0293",
   "email": "sales@groompro.ph",
   "productIds": [
    "pr4",
    "pr5"
   ]
  },
  {
   "id": "sp3",
   "name": "VetCare Pharma",
   "contact": "Dr. Liza Chua",
   "phone": "+63 919 555 0377",
   "email": "supply@vetcarepharma.ph",
   "productIds": [
    "pr6"
   ]
  },
  {
   "id": "sp4",
   "name": "Pawsome Goods Trading",
   "contact": "Marco Tan",
   "phone": "+63 917 555 0461",
   "email": "hello@pawsomegoods.ph",
   "productIds": [
    "pr7",
    "pr8"
   ]
  }
 ],
 "purchaseOrders": [
  {
   "id": "po1",
   "supplierId": "sp1",
   "lines": [
    {
     "productId": "pr1",
     "qty": 10,
     "unitPrice": 1120
    },
    {
     "productId": "pr3",
     "qty": 12,
     "unitPrice": 290
    }
   ],
   "status": "draft",
   "createdAt": "@D-2T10:00:00"
  },
  {
   "id": "po2",
   "supplierId": "sp3",
   "lines": [
    {
     "productId": "pr6",
     "qty": 10,
     "unitPrice": 1040
    }
   ],
   "status": "sent",
   "createdAt": "@D-6T14:30:00"
  },
  {
   "id": "po3",
   "supplierId": "sp2",
   "lines": [
    {
     "productId": "pr4",
     "qty": 20,
     "unitPrice": 350
    }
   ],
   "status": "received",
   "createdAt": "@D-10T09:00:00"
  }
 ],
 "messageTemplates": [
  {
   "id": "mt1",
   "name": "Appointment reminder",
   "channel": "Both",
   "category": "Appointments",
   "body": "Hi {{ownerName}}! Just a friendly reminder: {{petName}}’s appointment is on {{date}}. Reply YES to confirm."
  },
  {
   "id": "mt2",
   "name": "Vaccination due",
   "channel": "Both",
   "category": "Health",
   "body": "Hi {{ownerName}}! {{petName}} is due for a vaccination on {{date}}. Reply here and we’ll find a slot for you."
  },
  {
   "id": "mt3",
   "name": "Order ready",
   "channel": "Push",
   "category": "Orders",
   "body": "Hi {{ownerName}}! {{petName}}’s order is ready for pickup. Show your pickup code at the counter."
  },
  {
   "id": "mt4",
   "name": "Grooming reminder",
   "channel": "SMS",
   "category": "Grooming",
   "body": "Hi {{ownerName}}! It’s been a while — {{petName}} is due for a grooming session. Shall we book one in?"
  },
  {
   "id": "mt5",
   "name": "We miss you",
   "channel": "Both",
   "category": "Re-engagement",
   "body": "Hi {{ownerName}}! We haven’t seen {{petName}} since {{date}}. Book a checkup and we’ll look after them."
  }
 ],
 "feedbacks": [
  {
   "id": "fb1",
   "ownerId": "o1",
   "petName": "Biscuit",
   "rating": 5,
   "comment": "Dr. Alvarez was thorough and explained everything before doing it. Biscuit barely noticed the shots.",
   "createdAt": "@D-2T12:10:00",
   "serviceId": "sv1"
  },
  {
   "id": "fb2",
   "ownerId": "o2",
   "petName": "Mochi",
   "rating": 4,
   "comment": "Grooming came out great. Just a slightly longer wait than the booked slot.",
   "createdAt": "@D-4T13:30:00",
   "serviceId": "sv4"
  },
  {
   "id": "fb3",
   "ownerId": "o3",
   "petName": "Coco",
   "rating": 5,
   "comment": "The dental cleaning reminder came right on time and pickup was smooth.",
   "createdAt": "@D-7T14:05:00",
   "serviceId": "sv3"
  },
  {
   "id": "fb4",
   "ownerId": "o4",
   "petName": "Luna",
   "rating": 3,
   "comment": "Vaccination was fine, but the booking reminder arrived after our visit.",
   "createdAt": "@D-8T11:20:00",
   "serviceId": "sv2"
  },
  {
   "id": "fb5",
   "ownerId": "o5",
   "petName": "Pepper",
   "rating": 5,
   "comment": "The surgery team called after the operation to check on Pepper. Meant a lot.",
   "createdAt": "@D-9T16:45:00"
  },
  {
   "id": "fb6",
   "ownerId": "o6",
   "petName": "Milo",
   "rating": 4,
   "comment": "Kitten care package was good value. The weight chart printout was a nice touch.",
   "createdAt": "@D-11T12:15:00"
  },
  {
   "id": "fb7",
   "ownerId": "o2",
   "petName": "Mochi",
   "rating": 2,
   "comment": "The ear care felt rushed — the follow-up notes were never sent.",
   "createdAt": "@D-28T10:30:00",
   "serviceId": "sv6"
  }
 ],
 "leaveRequests": [
  {
   "id": "lr1",
   "memberId": "s3",
   "memberName": "Ana Reyes",
   "kind": "leave",
   "startDate": "@D+15",
   "endDate": "@D+17",
   "reason": "Family trip to Baguio — flights already booked.",
   "status": "pending"
  },
  {
   "id": "lr2",
   "memberId": "s2",
   "memberName": "Miguel Cruz",
   "kind": "shiftSwap",
   "startDate": "@D+3",
   "endDate": "@D+3",
   "reason": "Swap Wednesday evening shift with Ana (she agreed).",
   "status": "pending"
  },
  {
   "id": "lr3",
   "memberId": "s3",
   "memberName": "Ana Reyes",
   "kind": "leave",
   "startDate": "@D-20",
   "endDate": "@D-19",
   "reason": "Dental appointment and recovery.",
   "status": "approved",
   "decidedBy": "Joanne",
   "decidedAt": "@D-28T09:00:00"
  },
  {
   "id": "lr4",
   "memberId": "s2",
   "memberName": "Miguel Cruz",
   "kind": "leave",
   "startDate": "@D-13",
   "endDate": "@D-12",
   "reason": "Car maintenance appointment.",
   "status": "declined",
   "decidedBy": "Joanne",
   "decidedAt": "@D-18T11:30:00"
  }
 ],
 "branches": [
  {
   "id": "br-main",
   "name": "CarePaws Greenhills (Main)",
   "address": "148 Ortigas Ave, Greenhills, San Juan City",
   "phone": "+63 2 8724 0101",
   "hours": "Mon–Sat 9:00 AM–7:00 PM · Sun 10:00 AM–4:00 PM"
  },
  {
   "id": "br-bgc",
   "name": "CarePaws BGC Satellite",
   "address": "Unit 3F, High Street South Corporate Plaza, BGC, Taguig City",
   "phone": "+63 2 8845 0202",
   "hours": "Tue–Sat 10:00 AM–6:00 PM"
  }
 ]
} as const;

export type DemoData = typeof DEMO_DATA;
