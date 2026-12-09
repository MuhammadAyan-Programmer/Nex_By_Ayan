export type ProjectCategory =
  | 'Translation & Localization'
  | 'Transcription'
  | 'Audio Annotation'
  | 'Text Annotation'
  | 'Image Annotation'
  | 'Video Annotation'
  | 'AI Data Collection'
  | 'Data Labeling'
  | 'LLM Evaluation'
  | 'AI Model Evaluation'
  | 'Linguistic Evaluation'
  | 'Search / Relevance Evaluation'
  | 'Question & Answer (KQA/QA)'
  | 'Speech / ASR Projects'
  | 'Prompt Evaluation'
  | 'Content Evaluation'
  | 'Data Quality Assurance'
  | 'Other AI/Data Projects';

export type ProjectStatus = 'Draft' | 'Open' | 'Closed' | 'Completed';

export type ApplicationStatus = 'Applied' | 'Under Review' | 'Approved' | 'Rejected' | 'Waitlisted';

export type PaymentMethodType = 'Payoneer' | 'PayPal' | 'Airtm' | 'Bank Account';

export type PaymentEarningStatus = 'Available' | 'Paid' | 'Processing' | 'Withdrawal Requested' | 'Rejected';

export type WithdrawalStatus = 'Withdrawal Requested' | 'Processing' | 'Paid' | 'Rejected';

export interface BankDetails {
  bankName: string;
  accountHolder: string;
  accountNumber: string;
  ibanNumber: string;
}

export interface PaymentMethod {
  id: string;
  userId: string;
  type: PaymentMethodType;
  email?: string;
  bankDetails?: BankDetails;
  isPrimary: boolean;
  createdAt: string;
}

export type PaymentType = 'Per Hour' | 'Per Item' | 'Per Task';
export type PaymentAmountType = 'fixed' | 'range';

export interface Project {
  id: string;
  name: string;
  category: ProjectCategory;
  projectType: string;
  description: string;
  language: string;
  sourceLanguage?: string;
  targetLanguage?: string;
  country: string;
  skillsRequired: string[];
  requiredContributors: number;
  approvedContributors: number;
  startDate: string;
  endDate: string;
  applicationDeadline: string;
  qualificationRequired: boolean;
  qualificationTestInfo?: string;
  minimumRequirement?: string;
  instructions: string;
  communityLink: string;
  announcement?: string;
  status: ProjectStatus;
  paymentType?: PaymentType;
  paymentRateType?: PaymentAmountType;
  paymentAmount?: number;
  paymentAmountMin?: number;
  paymentAmountMax?: number;
  ratePay?: string;
  createdAt: string;
}

export interface UploadedFileMeta {
  name: string;
  size: number;
  type: string;
  dataUrl?: string;
  uploadedAt: string;
}

export interface UserProfile {
  id: string;
  firstName: string;
  lastName: string;
  displayName?: string;
  email: string;
  phone?: string;
  country: string;
  languages: string[];
  languageProficiency: Record<string, string>;
  skills: string[];
  verifiedSkills?: string[];
  endorsedSkills?: string[];
  experience: string;
  bio?: string;
  cvLink?: string;
  resumeUrl?: string;
  resumeText?: string;
  resumeFile?: UploadedFileMeta;
  role: 'contributor' | 'admin';
  isEmailVerified: boolean;
  emailVerified?: boolean;
  profileStatus: 'Complete' | 'Incomplete';
  avatar?: string;
  status?: 'active' | 'suspended';
  approvalStatus?: 'pending' | 'approved' | 'rejected';
  approvalDate?: string;
  rejectionReason?: string;
  createdAt?: string;
  verificationToken?: string;
  verificationTokenExpiresAt?: number;
  requiresEmailVerification?: boolean;
  nda_signed_version?: string | null;
  nda_signed_at?: string | null;
}

export interface ProjectApplication {
  id: string;
  projectId: string;
  projectName: string;
  projectCategory: ProjectCategory;
  userId: string;
  userName: string;
  userEmail: string;
  phone?: string;
  country: string;
  languages: string[];
  languageProficiency: string;
  experience: string;
  skills: string[];
  cvLink?: string;
  resumeText?: string;
  resumeFile?: UploadedFileMeta;
  additionalInfo?: string;
  status: ApplicationStatus;
  appliedDate: string;
  reviewedDate?: string;
  notes?: string;
}

export type Application = ProjectApplication;

export interface ProjectUpdate {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  message: string;
  instructions?: string;
  communityLink?: string;
  createdAt: string;
  readByUserIds: string[];
}

export interface QuickTask {
  id: string;
  title: string;
  description: string;
  instructions: string;
  submissionRequirements: string;
  referenceLink?: string;
  reward?: string;
  status: 'active' | 'closed';
  createdAt: string;
  updatedAt?: string;
}

export type QuickTaskSubmissionStatus = 'pending' | 'approved' | 'rejected';

export interface QuickTaskSubmission {
  id: string;
  taskId: string;
  taskTitle: string;
  userId: string;
  userName: string;
  userEmail: string;
  submittedUrl?: string;
  submittedText?: string;
  status: QuickTaskSubmissionStatus;
  submittedAt: string;
  adminFeedback?: string;
  reviewedAt?: string;
  reviewedBy?: string;
}

export interface ProjectPaymentRecord {
  id: string;
  projectName: string;
  projectBatch: string;
  totalTasksSubmitted: number;
  totalApprovedTasks?: number;
  totalPaymentDistributed: number;
  paymentDate: string; // YYYY-MM-DD
  additionalNotes?: string;
  createdAt: string;
  updatedAt?: string;
  createdBy?: string;
}

export interface ContributorEarning {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  projectId: string;
  projectName: string;
  amount: number;
  currency: string;
  status: 'Available' | 'Paid' | 'Processing';
  paymentDate: string;
  createdAt?: string;
  creditedBy?: string;
  source?: 'admin_bulk_credit' | 'admin_manual_credit' | 'milestone';
  batchId?: string;
  notes?: string;
}

export interface BulkCreditBatchResultItem {
  email: string;
  userId?: string;
  userName?: string;
  amount?: number;
  earning?: ContributorEarning;
  status: 'success' | 'failed';
  reason?: string;
}

export interface BulkCreditBatchResponse {
  success: boolean;
  batchId: string;
  projectName: string;
  amountPerUser: number;
  totalCreditedAmount: number;
  duplicatePrevented?: boolean;
  message: string;
  succeeded: BulkCreditBatchResultItem[];
  failed: BulkCreditBatchResultItem[];
  createdAt: string;
}

export interface WithdrawalRequest {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  amount: number;
  paymentMethodType: PaymentMethodType;
  paymentMethodDetails: string;
  requestDate: string;
  processedDate?: string;
  status: WithdrawalStatus;
  rejectionReason?: string;
}

export interface NotificationItem {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: 'project_update' | 'application_status' | 'payment' | 'system';
  link?: string;
  date: string;
  read: boolean;
}

export interface MaintenanceConfig {
  enabled: boolean;
  startDateTime: string; // ISO string or local YYYY-MM-DDTHH:mm
  endDateTime: string;   // ISO string or local YYYY-MM-DDTHH:mm
  title: string;
  message: string;
  lastUpdated?: string;
  updatedBy?: string;
}

export type MaintenanceStatus = 'disabled' | 'scheduled' | 'active' | 'ended';

export interface MaintenanceState {
  config: MaintenanceConfig;
  isActive: boolean;
  status: MaintenanceStatus;
  timeRemainingMs: number;
  timeUntilStartMs: number;
}

export interface NdaVersion {
  id: string;
  version: string;
  title: string;
  full_text: string;
  sha256_hash: string;
  created_at: string;
  is_active: boolean;
  created_by?: string;
}

export interface NdaStatusInfo {
  enforcementEnabled?: boolean;
  requiresSignature: boolean;
  signed?: boolean;
  exempt: boolean;
  activeVersion: string;
  signedVersion: string | null;
  signedAt: string | null;
  needsReSign: boolean;
  latestSignatureId?: string;
}

export interface NdaPrefillData {
  fullLegalName: string;
  cnicIdNumber: string;
  dateOfBirth: string;
  address: string;
  cityCountry: string;
  place: string;
  email: string;
  phone: string;
}

export interface NdaSettings {
  nda_enforcement_enabled: boolean;
  updated_at?: string;
  updated_by?: string;
}

export interface NdaSettingAuditEntry {
  id: string;
  admin_id: string;
  old_value: boolean;
  new_value: boolean;
  timestamp: string;
  ip: string;
}

export interface NdaSignPayload {
  fullLegalName: string;
  cnicIdNumber: string;
  dateOfBirth: string;
  address: string;
  cityCountry: string;
  place: string;
  email: string;
  phone: string;
  ageConfirmation: boolean;
  typedSignature: string;
  signatureImage?: string | null;
  scrolledToBottom: boolean;
  ndaTextHash: string;
}

export interface NdaSignReceipt {
  success: boolean;
  message: string;
  signatureId: string;
  signedAt: string;
  ndaVersion: string;
  ndaTextHash: string;
  emailSent: boolean;
  ndaStatus: NdaStatusInfo;
}

export interface AdminNdaUserRow {
  userId: string;
  name: string;
  email: string;
  role: 'contributor' | 'admin';
  approvalStatus: 'pending' | 'approved' | 'rejected';
  complianceStatus: 'signed' | 'not_signed' | 'needs_resign' | 'exempt';
  signedVersion: string | null;
  signedAt: string | null;
  signatureId: string | null;
  maskedCnic: string | null;
  place: string | null;
  activeVersion: string;
}

export interface AdminNdaOverviewResponse {
  success: boolean;
  activeVersion: {
    id: string;
    version: string;
    title: string;
    sha256_hash: string;
    created_at: string;
    full_text: string;
  };
  versions: Array<{
    id: string;
    version: string;
    title: string;
    sha256_hash: string;
    created_at: string;
    is_active: boolean;
    created_by?: string;
  }>;
  settings: NdaSettings;
  counts: {
    totalUsers: number;
    signedCount: number;
    unsignedCount: number;
    needsResignCount: number;
    exemptCount: number;
    willRequireSignatureCount?: number;
  };
  users: AdminNdaUserRow[];
  auditLogs?: NdaSettingAuditEntry[];
}
