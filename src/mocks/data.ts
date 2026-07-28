// Seeded mock data for the three demo domains.
// Flows are reproducible (e.g. patient P001 Arjun Sharma, ₹2,25,000 of treatments).

export interface MockPatient {
  id: string;
  name: string;
  age: number;
  ward: string;
  policyNumber: string;
  treatments: { name: string; doctor: string; cost: number; date: string }[];
}
export const patients: MockPatient[] = [
  {
    id: "P001",
    name: "Arjun Sharma",
    age: 54,
    ward: "Cardiology",
    policyNumber: "SH-2024-001",
    treatments: [
      { name: "Coronary Angiography", doctor: "Dr. Mehta", cost: 45000, date: "2026-07-20" },
      { name: "Stent Placement", doctor: "Dr. Mehta", cost: 180000, date: "2026-07-22" },
    ],
  },
  {
    id: "P002",
    name: "Lakshmi Iyer",
    age: 41,
    ward: "Orthopaedics",
    policyNumber: "SH-2024-077",
    treatments: [
      { name: "Knee Arthroscopy", doctor: "Dr. Rao", cost: 95000, date: "2026-07-18" },
    ],
  },
];

export interface MockClaim {
  id: string;
  patientId: string;
  patientName: string;
  policyNumber: string;
  totalAmount: number;
  claimedAmount: number;
  treatmentSummary: string;
  status: "Pending" | "Under Review" | "Approved" | "Rejected";
  approvedAmount?: number;
  remarks?: string;
  sourceAgent?: string;
  createdAt: number;
}
export const claims: MockClaim[] = [];

export interface MockStock {
  sku: string;
  name: string;
  onHand: number;
  threshold: number;
  supplier: string;
}
export const stock: MockStock[] = [
  { sku: "SKU-77", name: "Aluminium Housing", onHand: 12, threshold: 50, supplier: "supplier-agent" },
  { sku: "SKU-12", name: "Steel Bearing", onHand: 320, threshold: 100, supplier: "supplier-agent" },
];

export interface MockPO {
  id: string;
  sku: string;
  qty: number;
  status: "Open" | "Approved" | "Dispatched" | "Received";
  amount: number;
  supplier: string;
  createdAt: number;
}
export const purchaseOrders: MockPO[] = [];

export interface MockApplication {
  id: string;
  jobId: string;
  candidate: string;
  cvSummary: string;
  yearsExp: number;
  score?: number;
  status: "New" | "Shortlisted" | "Rejected" | "Interview Scheduled";
  interviewSlot?: string;
  createdAt: number;
}
export const applications: MockApplication[] = [
  {
    id: "APP-501",
    jobId: "JOB-ENG-7",
    candidate: "Priya Nair",
    cvSummary: "Senior backend engineer, Node/Go, distributed systems, 7 yrs",
    yearsExp: 7,
    status: "New",
    createdAt: Date.now(),
  },
];
