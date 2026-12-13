// Shapes of the admin api (backend/src/admin). Every list is server-side paged, sorted and filtered:
// GET /api/admin/<list>?page=1&pageSize=20&sort=<field>&order=asc|desc&<filters>.

export type Page<T> = { items: T[]; total: number; page: number; pageSize: number };
export type SortOrder = "asc" | "desc";

export type Count = { key: string; label: string; count: number };

/** GET /api/admin/stats (cached 5 min on the server). */
export type AdminStats = {
  totals: {
    users: number;
    verified: number;
    active7d: number;
    suspended: number;
    deleted: number;
    matches: number;
    openReports: number;
    openUniversityRequests: number;
  };
  byUniversity: Count[];
  byDivision: Count[];
  /** top 15 districts */
  byDistrict: Count[];
  byGender: Count[];
  byObjective: Count[];
  /** last 30 days, oldest first; day = YYYY-MM-DD (Dhaka) */
  perDay: { day: string; matches: number; signups: number }[];
  computedAt: string;
};

export type AdminUserStatus = "active" | "suspended" | "deleted";

/** GET /api/admin/users?q=&status=active|suspended|deleted|all&sort=createdAt|name|email|lastSeenAt|openReports */
export type AdminUser = {
  id: string;
  email: string;
  name: string;
  role: "user" | "admin";
  university: string | null;
  status: AdminUserStatus;
  suspendedUntil: string | null;
  suspendReason: string | null;
  deletedAt: string | null;
  hidden: boolean;
  verified: boolean;
  completion: number;
  openReports: number;
  createdAt: string;
  lastSeenAt: string | null;
};

// POST /api/admin/users/:id/suspend   { reason: string (3..300), days: number | null }  (null = until lifted) → AdminUser
// POST /api/admin/users/:id/unsuspend {}                                                → AdminUser
// POST /api/admin/users/:id/delete    { reason: string }  soft delete, restorable 30 days  → AdminUser
// POST /api/admin/users/:id/restore   {}                                                → AdminUser
// POST /api/admin/users/:id/unhide    {}  clears an auto-hide after reports              → AdminUser

export type ReportStatus = "open" | "dismissed" | "actioned";
export type ReportReason = "fake_profile" | "harassment" | "inappropriate_photo" | "spam" | "underage" | "other";

/** GET /api/admin/reports?status=open|dismissed|actioned|all&reason=&sort=createdAt&order= */
export type AdminReport = {
  id: string;
  reason: ReportReason;
  details: string | null;
  /** a copy of a reported chat message; always null until chat ships */
  messageCopy: string | null;
  status: ReportStatus;
  resolution: string | null;
  createdAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  reporter: { id: string; name: string };
  reported: { id: string; name: string; email: string; status: AdminUserStatus; hidden: boolean };
  /** distinct open reporters of the reported user in the last 24 h */
  recentReporters: number;
};

// POST /api/admin/reports/:id/resolve { action: "dismiss" | "warn" | "suspend", note: string, days?: number | null } → AdminReport

/** GET /api/admin/university-requests?status=open|dismissed|actioned|all */
export type UniversityRequest = {
  id: string;
  email: string;
  domain: string;
  universityName: string;
  status: ReportStatus;
  createdAt: string;
};

// POST /api/admin/university-requests/:id/approve
//   { slug, name, shortName, type: "public" | "private", division, district, domains: string[] } → UniversityRequest
// POST /api/admin/university-requests/:id/reject {} → UniversityRequest

/** GET /api/admin/audit?action=&actorId=&targetId=&sort=createdAt&order= */
export type AuditRow = {
  id: number;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  /** the person's or university's name, when the target still exists */
  targetName: string | null;
  data: Record<string, unknown>;
  ip: string | null;
  createdAt: string;
};

/** Errors: 401 signed out, 403 { message: "Admins only." } for non-admins, 404 unknown id, 422 { message, code } bad action. */
