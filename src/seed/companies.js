// Starting content for each company. Facts come from ravity.io, rfleet.ai and Maruti Suzuki's
// press release of 21 Nov 2025. Everything here can be edited in the app after the first start.
const settings = {
  sender_name: '', reply_to: '', postal_address: '', whatsapp_language: 'en', mailbox_gap_minutes: 4,
  window: { timezone: 'Asia/Kolkata', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], from: '09:30', to: '18:00' },
  caps: { smtp: 40, resend: 1000, whatsapp: 250 },
};
const address = '4th floor, SV Arcade Building, 1321, 27th Main Rd, Sector 2, HSR Layout, Bengaluru 560102, India';
const e = (delay_days, subject, body) => ({ channel: 'email', delay_days, subject, body });
const li = (delay_days, body) => ({ channel: 'linkedin', delay_days, body });
const call = (delay_days, body) => ({ channel: 'call', delay_days, body });
const wa = (delay_days, wa_template, body) => ({ channel: 'whatsapp', delay_days, wa_template, body });

export const COMPANIES = [
{
  slug: 'ravity', name: 'Ravity', stage: 'live', position: 1,
  brand: { shell: '#010A71', accent: '#010A71', mark: '#F778BA', logo: '/brand/ravity.png' },
  settings: { ...settings, sender_name: 'Vikas from Ravity', reply_to: 'sales@ravity.io', postal_address: address },
  profile: {
    legal_name: 'Ravity Software Solutions Private Limited', website: 'https://ravity.io', demo_url: 'https://ravity.io/request-demo',
    tagline: 'The AI revolution for mobility intelligence',
    about: 'Ravity is a Bengaluru company, founded in 2022, that turns connected vehicle data into decisions for vehicle makers. Its platform helps quality, engineering, after-sales and data teams at OEMs find problems sooner, understand causes and build new services.',
    buyers: 'Heads of quality, after-sales, engineering, connected car and data at vehicle makers and suppliers',
    voice: 'Calm, technical and specific. Talks to senior automotive people as equals. Leads with the problem, not the technology.',
    products: [
      { name: 'Connected Mobility Platform', what: 'The data foundation: takes in vehicle, dealer and failure data at scale' },
      { name: 'Sage AI', what: 'An assistant that answers questions across that data and guides decisions' },
      { name: 'Agents of Mobility', what: 'AI agents that do routine work for each department' },
      { name: 'Quality Intelligence', what: 'Moves quality teams from reactive to predictive' },
      { name: 'Engineering Acceleration', what: 'Shortens development cycles with real driving data' },
      { name: 'Data Monetization', what: 'Turns vehicle data into services that customers and partners pay for' },
      { name: 'Customer Experience', what: 'Uses vehicle data to improve ownership and after-sales' },
      { name: 'Compliance & Sustainability', what: 'Emission and regulatory reporting from real driving' },
      { name: 'Fleet Optimization', what: 'Unified fleet operations. Sold as RFleet' },
    ],
    proof: [
      'Maruti Suzuki invested in Ravity through its Innovation Fund (November 2025)',
      'nasscom Emerge 50 winner',
      'Works with vehicle makers including Maruti Suzuki, Renault and MG',
      'Case study: failure prediction for a global OEM across 500,000 vehicles, 4 models and 400+ signals',
      'Case study: a market quality AI agent for a global OEM preparing for 10+ vehicle launches',
      'Case study: vehicle reliability work for a European OEM, starting with 10,000 vehicles and 450+ signals',
      'Case study: bill-of-materials analytics across 2 platforms, 20+ models and 50,000+ parts',
      'Case study: road condition monitoring for a global heavy vehicle maker working in mines',
    ],
  },
  audiences: [
    { key: 'customers', name: 'Current customers', description: 'Everyone already working with Ravity.', rules: { relationship: ['customer'] } },
    { key: 'quality', name: 'OEM quality and warranty leaders', description: 'People who own field failures and warranty cost.', rules: { relationship: ['prospect'], title_has: ['quality', 'warranty', 'reliability'] } },
    { key: 'aftersales', name: 'After-sales and customer experience', description: 'People who own service, parts and ownership experience.', rules: { relationship: ['prospect'], title_has: ['after sales', 'aftersales', 'after-sales', 'service', 'customer experience'] } },
    { key: 'engineering', name: 'Engineering and connected car', description: 'R&D, software-defined vehicle and telematics leaders.', rules: { relationship: ['prospect'], title_has: ['engineering', 'r&d', 'connected', 'sdv', 'telematics', 'software'] } },
    { key: 'quiet', name: 'Gone quiet for 90 days', description: 'Prospects with no activity in the last three months.', rules: { relationship: ['prospect'], stage: ['contacted', 'engaged'], quiet_days: 90 } },
    { key: 'found-referral', name: 'Referred by a customer', description: 'People your customers told you about.', rules: { relationship: ['prospect'], tags: ['found-referral'] } },
  ],
  playbooks: [
    { key: 'customer-expand', name: 'Show customers what else we do', goal: 'Second use case with an existing customer', audience: 'customers', why: 'Start here. People who already trust you reply most.',
      steps: [
        e(0, 'What your vehicle data could do next', `Hi {{first_name|there}},

Teams often start with one use of their vehicle data and then find that the same data answers questions for other departments.

Two examples: quality teams spotting part failures earlier, and after-sales teams reaching owners before a breakdown.

Would a 30-minute review of what {{organisation|your team}} could switch on next be useful? Reply with a day that suits you and I will set it up.

{{sender}}`),
        e(6, 'One example, from a quality team', `Hi {{first_name|there}},

A short example to make my last note concrete.

A global OEM wanted to move from reacting to market quality issues to predicting them. We worked across 500,000 vehicles, 4 models and more than 400 signals, and gave the team failure prediction plus a digital twin of each failed vehicle.

If that is close to something on your list, reply "yes" and I will bring the details to a call.

{{sender}}`),
        call(4, `Open: "You saw our note about other uses of your vehicle data. I wanted to ask what is on your list for this year."
Ask: Which department asks you for vehicle data most? What takes longest to answer today? Who else should see this?
Agree: a 30-minute review with one more department in the room.`),
      ] },
    { key: 'warranty', name: 'Find failures before the warranty claim', goal: 'First meeting with a quality leader', audience: 'quality', why: 'The strongest Ravity story, with two case studies behind it.',
      steps: [
        li(0, `Hi {{first_name}}, I work on early failure detection from connected vehicle data at Ravity. I would like to follow how {{organisation|your team}} approaches field quality. Happy to connect.`),
        e(2, 'Field failures at {{organisation|your plant}}', `Hi {{first_name|there}},

When a part starts failing in the field, how long is it before your team sees a pattern?

For many OEMs the first signal is still the warranty claim. The vehicles were reporting the change earlier, but the data sits apart from the dealer and failure records.

Ravity joins those records and flags the vehicles and parts most likely to fail. Is this a problem you are working on this year?

{{sender}}`),
        e(5, 'How one OEM approached it', `Hi {{first_name|there}},

A European OEM came to us because repeat failures were raising warranty costs and hurting trust.

We started small: 10,000 vehicles and 450+ signals, with a time-based digital twin for each vehicle, then a path to extend it further.

I can walk you through what the first weeks looked like. Would 20 minutes next week work?

{{sender}}`),
        e(7, 'Should I close this?', `Hi {{first_name|there}},

I have not heard back, so I will assume the timing is wrong and stop here.

If field quality moves up the list later, this page is the quickest way to reach us: {{demo_link}}

{{sender}}`),
      ] },
    { key: 'aftersales', name: 'Turn vehicle data into after-sales revenue', goal: 'First meeting with an after-sales leader', audience: 'aftersales', why: 'For service, parts and ownership teams.',
      steps: [
        e(0, 'Service visits you can see coming', `Hi {{first_name|there}},

Connected vehicles know they need attention before the owner does. Few service teams get to use that.

Ravity turns vehicle signals into a list a service team can act on: which owners to call, about what, and how soon.

Is anyone at {{organisation|your company}} working on this already? If it is not you, I would be grateful for a pointer.

{{sender}}`),
        li(3, `Hi {{first_name}}, I sent you a note about using vehicle signals to plan service visits. If it is easier to talk here, I am happy to.`),
        e(5, 'What owners notice', `Hi {{first_name|there}},

Owners rarely notice connected car features. They do notice a call that says "your battery is weakening, shall we fix it on Saturday?"

That is the kind of service we help OEMs build on data they already collect.

You can pick a time to see it here: {{demo_link}}

{{sender}}`),
      ] },
    { key: 'launches', name: 'Real driving data for engineering teams', goal: 'Technical demo with an engineering leader', audience: 'engineering', why: 'For R&D, connected car and software-defined vehicle teams.',
      steps: [
        e(0, 'What test drives miss', `Hi {{first_name|there}},

Test fleets are small and carefully driven. Customers are neither.

Ravity gives engineering teams a way to ask questions of real driving data, across petrol, hybrid, CNG and electric vehicles, without building the data plumbing first.

What is the one question about real-world use your team cannot answer today?

{{sender}}`),
        e(5, 'Parts, software and one view of both', `Hi {{first_name|there}},

One more area where engineering teams ask for help: connecting bills of materials with software versions and field data.

For a Europe-based global OEM we linked 50,000+ parts across 20+ models, so teams could judge the risk of a failing part or an over-the-air update faster.

Worth a technical session with your team? {{demo_link}}

{{sender}}`),
      ] },
    { key: 'ask-referral', name: 'Ask customers who else we should meet', goal: 'Two names from each happy customer', audience: 'customers', why: 'A name from a customer opens more doors than any list. Run it once, after good news.',
      steps: [
        e(0, 'Who else should we talk to?', `Hi {{first_name|there}},

I hope Ravity is useful to your team. If anything is not working well, reply and tell me first.

If it is, may I ask a favour? Is there a colleague at another plant, brand or supplier who has the same problems you had? One or two names are plenty.

Please tell me if I may say you suggested it.

{{sender}}`),
        call(6, `Open: "I wrote to ask whether you know someone with the same problems."
Ask: Is everything working for you? Who do you compare notes with? May I mention your name?
Agree: one name, and whether we may use theirs. Then press Add a referral on their contact page.`),
      ] },
    { key: 'referred', name: 'Write to people a customer named', goal: 'A first conversation', audience: 'found-referral', why: 'For the names your customers give you.',
      steps: [
        e(0, 'An introduction', `Hi {{first_name|there}},

{{referrer|Someone who knows your work}} suggested I write to you.

I work at Ravity. We turn connected vehicle data into earlier warnings and better service for vehicle makers.

Would a 30-minute conversation be useful, to see if any of it fits {{organisation|your team}}?

{{sender}}`),
        call(4, `Open: "{{referrer|Someone who knows your work}} suggested we speak."
Ask: What is the problem that costs you the most time? How do you handle it today?
Agree: a short demo with a date.`),
      ] },
    { key: 'welcome', name: 'Answer every demo request', goal: 'Book the demo while interest is high', trigger: 'form', why: 'Runs by itself for people who fill in your form.',
      steps: [
        e(0, 'Your Ravity demo', `Hi {{first_name|there}},

Thank you for asking about Ravity. One of us will reply personally within one working day to fix a time.

To make the demo useful, reply with one line: which question about your vehicles would you most like answered?

{{sender}}`),
        e(3, 'Still interested in a demo?', `Hi {{first_name|there}},

I wanted to make sure our first note did not get lost. Is there a day this week or next that works for a 30-minute demo?

{{sender}}`),
      ] },
    { key: 'wake-up', name: 'Restart quiet conversations', goal: 'A reply from someone who went quiet', audience: 'quiet', why: 'Low effort. Run it once a quarter.',
      steps: [
        e(0, 'Has anything changed, {{first_name|there}}?', `Hi {{first_name|there}},

We spoke a while ago about vehicle data at {{organisation|your company}}. Since then Maruti Suzuki has invested in Ravity through its Innovation Fund, and we have built AI agents for quality and after-sales teams.

Is this worth another look now, or should I check back later in the year?

{{sender}}`),
      ] },
  ],
  posts: [
    `The warranty claim is the last signal of a failure, not the first.\n\nBy the time a claim arrives, the vehicle has often been reporting the change for weeks. The data exists. It sits apart from the dealer records and the failure history.\n\nJoining the three is less exciting than a new model launch. It is also where quality teams get their time back.\n\nIf you run field quality: what was the last issue you wish you had seen a month earlier?\n\n#AutomotiveQuality #ConnectedVehicles`,
    `Test fleets are small and carefully driven. Customers are neither.\n\nThat gap is why some problems only appear after launch: a hill route, a hot parking lot, a stop-start commute nobody tested.\n\nReal driving data does not replace test engineering. It tells you what to test next.\n\n#AutomotiveEngineering #SDV`,
    `Three questions to ask before buying any connected vehicle platform:\n\n1. Can it take in our dealer and failure records, or only vehicle signals?\n2. Can a quality engineer ask it a question without a data scientist?\n3. What will we do differently in week six?\n\nThe third one ends most pilots early. Ask it first.\n\n#ConnectedVehicles`,
  ],
},
{
  slug: 'rfleet', name: 'RFleet', stage: 'live', position: 2,
  brand: { shell: '#0A5A48', accent: '#0A5A48', mark: '#F2C230', logo: '' },
  settings: { ...settings, sender_name: 'Vikas from RFleet', reply_to: 'sales@ravity.io', postal_address: address },
  profile: {
    legal_name: 'Ravity Software Solutions Private Limited', website: 'https://rfleet.ai', demo_url: 'https://rfleet.ai',
    tagline: 'The fleet management platform that does work for you',
    about: 'RFleet (Ravity Fleet) is a fleet management platform that uses AI to take work off fleet teams: planning, daily operations, driver safety, maintenance and compliance.',
    buyers: 'Fleet owners, transport and operations managers, safety heads at transporters, employee transport, school bus, construction and leasing companies',
    voice: 'Plain and practical, like someone who has run a yard. Short sentences. Talks about drivers, fuel, breakdowns and fines, not about AI.',
    products: [
      { name: 'Fleet Sage', what: 'Ask in plain words which vehicles waste fuel or which drivers need attention, and get an answer' },
      { name: 'AI Fleet Manager', what: 'Seven agents for fleet optimisation, driver safety, maintenance, fraud, compliance, costs and planning' },
      { name: 'Cameras & Video', what: 'Front, cabin, rear and side dashcams with alerts for drowsiness, distraction, harsh braking and tailgating' },
      { name: 'Fleet Management System', what: 'Live GPS tracking, driver leaderboard, maintenance schedules and dispatch' },
    ],
    proof: [
      'Built by Ravity, which Maruti Suzuki invested in through its Innovation Fund (November 2025)',
      'nasscom Emerge 50 winner',
      'Indian rule: driver drowsiness alerts, lane departure warning and blind spot systems become mandatory for medium and heavy commercial vehicles from 1 January 2028 (government reply in the Lok Sabha, 12 February 2026)',
      'Indian rule: advanced emergency braking and electronic stability control for medium and heavy commercial vehicles from 1 October 2027 (same reply)',
    ],
  },
  audiences: [
    { key: 'customers', name: 'Current customers', description: 'Fleets already on RFleet.', rules: { relationship: ['customer'] } },
    { key: 'transporters', name: 'Transporters and logistics, 20+ vehicles', description: 'Goods fleets big enough to feel fuel and breakdown costs.', rules: { relationship: ['prospect'], industry: ['Logistics', 'Transport', 'Cold chain'], fleet_min: 20 } },
    { key: 'people-movers', name: 'Employee transport and school buses', description: 'Fleets that carry people, where safety comes first.', rules: { relationship: ['prospect'], industry: ['Employee transport', 'School', 'Bus operator', 'Travel'] } },
    { key: 'heavy', name: 'Construction, mining and leasing', description: 'Expensive vehicles, hard use, idle time.', rules: { relationship: ['prospect'], industry: ['Construction', 'Mining', 'Leasing'] } },
    { key: 'small', name: 'Small fleets, under 20 vehicles', description: 'Owner-run fleets. Quick sale by phone and WhatsApp.', rules: { relationship: ['prospect'], fleet_max: 19 } },
    { key: 'quiet', name: 'Gone quiet for 60 days', description: 'Prospects with no activity in two months.', rules: { relationship: ['prospect'], stage: ['contacted', 'engaged'], quiet_days: 60 } },
    { key: 'found-referral', name: 'Referred by a customer', description: 'People your customers told you about.', rules: { relationship: ['prospect'], tags: ['found-referral'] } },
  ],
  playbooks: [
    { key: 'customer-grow', name: 'Get customers using cameras and Fleet Sage', goal: 'Add a product to an existing fleet', audience: 'customers', why: 'Start here. Your customers already know you.',
      steps: [
        e(0, 'Ask your fleet a question', `Hi {{first_name|there}},

You can now ask RFleet questions in plain words. For example: "Which five vehicles wasted the most fuel last week?"

It is called Fleet Sage, and it works on the data you already have with us.

Reply with one question about your fleet and I will send you the answer it gives.

{{sender}}`),
        wa(4, 'fleet_sage_intro', `Hi {{first_name|there}}, this is RFleet. You can now ask questions about your fleet in plain words, such as which drivers need attention this week. Shall we show you on a 10-minute call?`),
        call(3, `Open: "Have you tried asking Fleet Sage a question yet?"
Ask: What do you check first every morning? Which vehicles worry you? Do you have cameras in any of them?
Agree: a 10-minute screen share, or a camera trial on two vehicles.`),
      ] },
    { key: 'mandate', name: 'Get ready for the 2028 safety rules', goal: 'Camera trial on a few vehicles', audience: 'transporters', why: 'The best reason to act now. The dates are set by the government.',
      steps: [
        e(0, 'Drowsiness alerts, mandatory from January 2028', `Hi {{first_name|there}},

From 1 January 2028, medium and heavy commercial vehicles in India will need driver drowsiness alerts, lane departure warning and blind spot systems. Emergency braking and stability control come earlier, on 1 October 2027.

You can start with driver alerts on the trucks you already run, so drivers are used to them before the rules arrive.

RFleet cameras warn the driver and show you the clip. Want to try them on two of your vehicles?

{{sender}}`),
        wa(3, 'safety_rules_2028', `Hi {{first_name|there}}, RFleet here. Driver drowsiness alerts become mandatory for medium and heavy commercial vehicles from 1 January 2028. Shall we send you a one-page summary of the dates?`),
        call(2, `Open: "I am calling about the drowsiness and braking rules coming for trucks. Has anyone walked you through the dates?"
Ask: How many of your vehicles are medium or heavy? When do you next buy? Have you had a night-driving incident in the last year?
Agree: a camera trial on two vehicles, with a date.`),
        e(5, 'Two vehicles, two weeks', `Hi {{first_name|there}},

The easiest way to judge cameras is on your own routes with your own drivers.

Pick two vehicles. We fit the cameras, you look at the alerts for two weeks, and then you decide.

Reply with the city where the vehicles are parked and I will check fitting dates.

{{sender}}`),
      ] },
    { key: 'fuel', name: 'Where does the fuel go?', goal: 'Demo with a fleet owner', audience: 'transporters', why: 'Fuel is the cost every owner knows by heart.',
      steps: [
        e(0, 'Which trucks burn more than they should?', `Hi {{first_name|there}},

If I asked which five of your {{fleet_size|}} vehicles waste the most fuel, could you tell me today?

Fleet Sage, inside RFleet, is built to answer exactly that kind of question in plain words.

Would you like to see it on a fleet like yours? It takes 20 minutes.

{{sender}}`),
        call(3, `Open: "I wrote to you about fuel. Who checks the fuel bills today, and how?"
Ask: What do you spend on fuel in a month? How do you catch a wrong fill? What would you do with a list of the five worst vehicles?
Agree: a 20-minute demo with whoever checks the bills.`),
        e(4, 'Fuel, detours and wrong fills', `Hi {{first_name|there}},

Three things to check this week, with or without us:

1. Vehicles idling for more than 30 minutes at the same stop.
2. Fills that are larger than the tank.
3. Trips that are longer than the same route last month.

RFleet is built to surface vehicles like these for you: {{demo_link}}

{{sender}}`),
      ] },
    { key: 'people-safety', name: 'Safer trips for staff and students', goal: 'Meeting with a transport or admin head', audience: 'people-movers', why: 'For companies and schools that answer for passengers.',
      steps: [
        e(0, 'Who is watching the road, and the driver?', `Hi {{first_name|there}},

When you run buses or cabs for {{organisation|your people}}, one tired driver is everyone's problem.

RFleet cameras warn the driver about drowsiness, phone use and tailgating as it happens. You see the clip and the trip, not a stack of reports.

Could I show you what an alert looks like?

{{sender}}`),
        call(3, `Open: "I sent a note about driver alerts for your buses."
Ask: Who answers when a parent or employee complains about a trip? Can you see where every vehicle is right now? How do you train a driver after an incident?
Agree: a demo with the person who handles complaints.`),
        e(4, 'A two-vehicle trial', `Hi {{first_name|there}},

If it helps your decision, start with two vehicles on your busiest route and look at the alerts together after a week.

Which route would you choose?

{{sender}}`),
      ] },
    { key: 'small-fleet', name: 'Quick start for small fleets', goal: 'A phone demo within a week', audience: 'small', why: 'Phone and WhatsApp first. Small owners rarely read long email.',
      steps: [
        call(0, `Open: "Do you run your vehicles yourself, or do you have a manager?"
Ask: How many vehicles? What went wrong last month? Do you know where each one is right now?
Agree: a 10-minute demo on WhatsApp video, today or tomorrow. Ask if we may send details on WhatsApp, and tick the permission box if they say yes.`),
        wa(1, 'small_fleet_hello', `Hi {{first_name|there}}, thank you for talking to RFleet. You can see every vehicle live, get service reminders and check driver behaviour from one screen. Shall we show you on a 10-minute call?`),
        e(3, 'Your fleet on one screen', `Hi {{first_name|there}},

RFleet shows you where every vehicle is, which ones need service and which drivers need a word. One screen, on your phone.

Reply with a good time to call and we will show you.

{{sender}}`),
      ] },
    { key: 'ask-referral', name: 'Ask customers who else we should meet', goal: 'Two names from each happy customer', audience: 'customers', why: 'A name from a customer opens more doors than any list. Run it once, after good news.',
      steps: [
        e(0, 'Who else should we talk to?', `Hi {{first_name|there}},

I hope RFleet is useful to your team. If anything is not working well, reply and tell me first.

If it is, may I ask a favour? Is there another fleet owner or transport manager who has the same problems you had? One or two names are plenty.

Please tell me if I may say you suggested it.

{{sender}}`),
        call(6, `Open: "I wrote to ask whether you know someone with the same problems."
Ask: Is everything working for you? Who do you compare notes with? May I mention your name?
Agree: one name, and whether we may use theirs. Then press Add a referral on their contact page.`),
      ] },
    { key: 'referred', name: 'Write to people a customer named', goal: 'A first conversation', audience: 'found-referral', why: 'For the names your customers give you.',
      steps: [
        e(0, 'An introduction', `Hi {{first_name|there}},

{{referrer|Someone who knows your work}} suggested I write to you.

I work at RFleet. We help fleets see fuel waste, driver safety and maintenance on one screen.

Would a 10-minute look on a call be useful, to see if any of it fits {{organisation|your team}}?

{{sender}}`),
        call(4, `Open: "{{referrer|Someone who knows your work}} suggested we speak."
Ask: What is the problem that costs you the most time? How do you handle it today?
Agree: a short demo with a date.`),
      ] },
    { key: 'welcome', name: 'Answer every demo request', goal: 'Book the demo while interest is high', trigger: 'form', why: 'Runs by itself for people who fill in your form.',
      steps: [
        e(0, 'Your RFleet demo', `Hi {{first_name|there}},

Thank you for asking about RFleet. We will call you within one working day.

Until then, one question so we show you the right thing: what costs you the most trouble today, fuel, breakdowns, drivers or paperwork?

{{sender}}`),
        wa(1, 'demo_followup', `Hi {{first_name|there}}, RFleet here about your demo request. What time suits you for a short call tomorrow?`),
      ] },
  ],
  posts: [
    `From 1 January 2028, medium and heavy commercial vehicles in India will need:\n\n- driver drowsiness alerts\n- lane departure warning\n- blind spot systems\n\nEmergency braking and stability control come first, on 1 October 2027.\n\nThe rules apply to vehicles. The habit has to be built with drivers, and that takes longer. Fleets that start with two vehicles this year will have an easier 2028.\n\n#FleetSafety #RoadSafety`,
    `Three fuel checks you can do this week without any software:\n\n1. Look for fills larger than the tank.\n2. Compare the same route, this month against last month.\n3. Ask why one truck idles longer than the others at the same stop.\n\nWe built RFleet for questions like these. But start with a pencil if you have to.\n\n#FleetManagement #Logistics`,
    `A driver leaderboard only works if the top of the list gets something.\n\nIf the only calls you make are to the bottom five, drivers learn to dislike the score. Call the top five first. Then see what happens to the middle.\n\n#FleetManagement`,
  ],
},
{
  slug: 'rlogistics', name: 'RLogistics', stage: 'planned', position: 3,
  brand: { shell: '#7A2E12', accent: '#8F3514', mark: '#FFB37A', logo: '' },
  settings,
  profile: {
    legal_name: '', website: '', demo_url: '', tagline: '',
    about: 'RLogistics is a planned logistics company from the team behind Ravity and RFleet. This description is a starting guess: rewrite it when the offer is decided.',
    buyers: 'Supply chain, logistics and procurement heads at manufacturers, distributors and online sellers',
    voice: 'Direct and dependable. Talks about delivery dates, damage and cost per trip.',
    products: [{ name: 'To be decided', what: 'Add the first service here before launch' }],
    proof: ['From the team behind Ravity and RFleet'],
  },
  audiences: [
    { key: 'customers', name: 'Current customers', description: 'Empty until launch.', rules: { relationship: ['customer'] } },
    { key: 'manufacturers', name: 'Manufacturers and distributors', description: 'Companies that ship every day.', rules: { relationship: ['prospect'], industry: ['Manufacturing', 'Distribution', 'FMCG', 'Pharma', 'Auto components'] } },
    { key: 'sellers', name: 'Online sellers and retail', description: 'Brands with many small shipments and returns.', rules: { relationship: ['prospect'], industry: ['E-commerce', 'Retail', 'D2C'] } },
    { key: 'waitlist', name: 'Launch list', description: 'People who asked to hear when RLogistics opens.', rules: { email_consent: ['opted_in'] } },
  ],
  playbooks: [
    { key: 'interviews', name: 'Learn from 20 shippers before launch', goal: 'Research calls, not sales', audience: 'manufacturers', why: 'Do this before anything is built. It shapes the offer and fills the launch list.',
      steps: [
        e(0, 'A question about how {{organisation|you}} ships', `Hi {{first_name|there}},

We run a vehicle data company and a fleet platform, and we are planning a logistics service. Before we build it, I am asking people who ship every day what goes wrong.

Could I ask you five questions on a 15-minute call? There is nothing to buy.

{{sender}}`),
        call(4, `Open: "This is not a sales call. We are planning a logistics service and I want to learn what goes wrong today."
Ask: Which lane gives you the most trouble? What happens when a delivery is late? How do you choose a transporter? What do you pay for that you wish you did not?
Agree: may we write to you when we open?  If yes, tick email permission.`),
      ] },
    { key: 'launch', name: 'Launch announcement', goal: 'First ten paying shippers', audience: 'waitlist', why: 'Ready for the day you open. Fill in the parts in brackets.',
      steps: [
        e(0, 'RLogistics is open', `Hi {{first_name|there}},

You asked to hear when we open. We now move goods on [first lanes], with [main promise].

We are taking ten shippers first, so that we can look after each one properly. Reply with a lane and a date and I will send a price.

{{sender}}`),
        e(5, 'Your first shipment', `Hi {{first_name|there}},

A quick note in case the first one was missed. Tell me one shipment you have coming up and I will reply with a price and a pickup time.

{{sender}}`),
      ] },
    { key: 'welcome', name: 'Answer every enquiry', goal: 'A reply within a day', trigger: 'form', why: 'Runs by itself for people who fill in your form.',
      steps: [e(0, 'Thank you for asking about RLogistics', `Hi {{first_name|there}},

Thank you for your interest. We are not open yet. You are on our list, and you will hear from us first.

If you have a lane that gives you trouble, reply and tell me about it. It helps us decide where to start.

{{sender}}`)] },
  ],
  posts: [],
}];
