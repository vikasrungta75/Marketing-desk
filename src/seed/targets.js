// Who each company should look for. These fill in the search on Contacts, Find new people.
// `industries` use Apollo's own names. `industry` is the word saved on the contact, so our audiences recognise it.
const BIG = ['1001,5000', '5001,10000', '10001,1000000'], MID = ['21,50', '51,200', '201,500', '501,1000'];
export const TARGETS = {
  ravity: [
    { key: 'quality', name: 'Quality and warranty leaders at vehicle makers', why: 'They own field failures and warranty cost. Your two strongest case studies are for them.', playbook: 'warranty', industry: 'Automotive OEM',
      titles: ['Head of Quality', 'Quality Director', 'VP Quality', 'Warranty Manager', 'Head of Warranty', 'Market Quality', 'Reliability Engineering Manager'], industries: ['automotive'], locations: ['India'], sizes: BIG,
      companies: 'Car, truck and two-wheeler manufacturers in India with more than 1000 employees' },
    { key: 'aftersales', name: 'After-sales and service leaders', why: 'They earn from service and parts, and lose owners after the warranty ends.', playbook: 'aftersales', industry: 'Automotive OEM',
      titles: ['Head of After Sales', 'VP Service', 'Head of Service', 'Aftersales Director', 'Head of Customer Experience', 'Head of Spare Parts'], industries: ['automotive'], locations: ['India'], sizes: BIG,
      companies: 'Vehicle manufacturers in India with a service and dealer network' },
    { key: 'engineering', name: 'Connected car and engineering leaders', why: 'They need real driving data and choose the technology.', playbook: 'launches', industry: 'Automotive OEM',
      titles: ['Head of Connected Car', 'Connected Vehicle', 'Head of Telematics', 'Director Engineering', 'Head of R&D', 'Software Defined Vehicle', 'Chief Technology Officer'], industries: ['automotive'], locations: ['India'], sizes: BIG,
      companies: 'Electric vehicle and connected car makers in India' },
  ],
  rfleet: [
    { key: 'transporters', name: 'Transporters and logistics fleets', why: 'Trucks on the road every day. The 2028 safety rules give them a date.', playbook: 'mandate', industry: 'Logistics',
      titles: ['Owner', 'Managing Director', 'Fleet Manager', 'Head of Fleet', 'Transport Manager', 'Operations Head', 'Head of Safety'], industries: ['transportation/trucking/railroad', 'logistics & supply chain', 'package/freight delivery'], locations: ['India'], sizes: MID,
      companies: 'Road transport and trucking companies in India with 20 to 1000 employees' },
    { key: 'staff-transport', name: 'Companies that run staff transport', why: 'IT parks and factories answer for every employee trip.', playbook: 'people-safety', industry: 'Employee transport',
      titles: ['Transport Manager', 'Head of Transport', 'Employee Transport', 'Head of Administration', 'Facilities Head', 'EHS Head'], industries: ['information technology & services', 'outsourcing/offshoring', 'pharmaceuticals', 'automotive'], locations: ['India'], sizes: BIG,
      companies: 'Large outsourcing and IT services companies in India with night shifts' },
    { key: 'schools', name: 'Schools with buses', why: 'Parents ask where the bus is. Safety comes first.', playbook: 'people-safety', industry: 'School',
      titles: ['Transport Manager', 'Transport In-charge', 'Administrator', 'Admin Head', 'Principal', 'Director'], industries: ['primary/secondary education', 'education management'], locations: ['India'], sizes: ['51,200', '201,500', '501,1000', '1001,5000'],
      companies: 'Private schools and school groups in India that run their own buses' },
    { key: 'heavy', name: 'Construction and mining fleets', why: 'Costly machines, hard use, and fuel that goes missing.', playbook: 'fuel', industry: 'Construction',
      titles: ['Head of Plant and Machinery', 'P&M Head', 'Equipment Manager', 'Fleet Manager', 'Transport Manager'], industries: ['construction', 'mining & metals', 'building materials'], locations: ['India'], sizes: ['201,500', '501,1000', ...BIG],
      companies: 'Construction, mining and ready-mix concrete companies in India' },
    { key: 'small', name: 'Small fleet owners', why: 'Quick to decide, by phone. Few are listed in Apollo, so add numbers from fairs and transport associations too.', playbook: 'small-fleet', industry: 'Transport',
      titles: ['Owner', 'Proprietor', 'Partner', 'Founder', 'Managing Director'], industries: ['transportation/trucking/railroad', 'logistics & supply chain'], locations: ['India'], sizes: ['1,10', '11,20'],
      companies: 'Small transport and truck rental companies in India' },
  ],
  rlogistics: [
    { key: 'manufacturers', name: 'Manufacturers that ship every day', why: 'Talk to 20 of them before you launch.', playbook: 'interviews', industry: 'Manufacturing',
      titles: ['Head of Supply Chain', 'Logistics Manager', 'Head of Logistics', 'Dispatch Manager', 'Procurement Head'], industries: ['consumer goods', 'food & beverages', 'pharmaceuticals', 'machinery', 'automotive'], locations: ['India'], sizes: ['201,500', '501,1000', '1001,5000'],
      companies: 'Consumer goods and pharma manufacturers in India with their own distribution' },
  ],
};
export const targets = slug => TARGETS[slug] || [];
