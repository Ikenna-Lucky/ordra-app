export const ORDRA_PERMISSIONS = [
  {
    key: 'locations.all',
    description: 'Access all branches and warehouses, subject to action permissions.',
  },
  {
    key: 'tenant.structure.manage',
    description: 'Manage tenant branches, warehouses and operating structure.',
  },
  {
    key: 'identity.members.manage',
    description: 'Invite users, manage tenant memberships and assign access scopes.',
  },
  {
    key: 'access.roles.read',
    description: 'View roles and permissions.',
  },
  {
    key: 'access.roles.manage',
    description: 'Create roles and assign permissions.',
  },
  {
    key: 'audit.events.read',
    description: 'View tenant audit events.',
  },
  {
    key: 'inventory.read',
    description: 'View inventory and warehouse availability.',
  },
  {
    key: 'inventory.manage',
    description: 'Manage stock movements, adjustments, holds and transfers.',
  },
  {
    key: 'master_data.read',
    description: 'View products, units, categories, customers and suppliers.',
  },
  {
    key: 'master_data.manage',
    description: 'Create and manage products, units, categories, customers and suppliers.',
  },
  {
    key: 'sales.orders.read',
    description: 'View sales orders and approval state.',
  },
  {
    key: 'sales.orders.manage',
    description: 'Create and manage sales orders.',
  },
  {
    key: 'sales.orders.approve',
    description: 'Approve sales orders and commercial exceptions.',
  },
  {
    key: 'purchasing.orders.read',
    description: 'View purchase orders and supplier ordering state.',
  },
  {
    key: 'purchasing.orders.manage',
    description: 'Create and manage purchase orders.',
  },
  {
    key: 'purchasing.orders.approve',
    description: 'Approve purchase orders and purchasing exceptions.',
  },
  {
    key: 'finance.ledger.read',
    description: 'View accounting periods, journals and ledger reports.',
  },
  {
    key: 'finance.ledger.manage',
    description: 'Manage journals, postings, payments and finance controls.',
  },
  {
    key: 'documents.manage',
    description: 'Request and inspect generated operational documents.',
  },
  {
    key: 'email.dispatch.manage',
    description: 'Request and inspect tenant email dispatch jobs.',
  },
  {
    key: 'notifications.read',
    description: 'View and manage personal notification centre items.',
  },
  {
    key: 'operations.jobs.read',
    description: 'View tenant background job health and failed job details.',
  },
  {
    key: 'operations.billing.read',
    description: 'View tenant subscription and platform billing records.',
  },
  {
    key: 'operations.billing.pay',
    description: 'Create and verify tenant platform subscription payments.',
  },
  {
    key: 'operations.usage.read',
    description: 'View tenant usage, workload and storage summary metrics.',
  },
  {
    key: 'operations.support_access.manage',
    description: 'Create, view and revoke tenant-approved platform support access grants.',
  },
  {
    key: 'operations.retention.manage',
    description: 'View and manage tenant data retention policy settings.',
  },
  {
    key: 'operations.data_export.manage',
    description: 'Request tenant data exports for compliance and portability.',
  },
  {
    key: 'reports.read',
    description: 'View saved report definitions and report library entries.',
  },
  {
    key: 'reports.manage',
    description: 'Create, update and archive saved report definitions.',
  },
  {
    key: 'exports.manage',
    description: 'Request and inspect tenant report and record exports.',
  },
  {
    key: 'files.read',
    description: 'Request short-lived download access for tenant-owned stored files.',
  },
] as const;

export type OrdraPermissionKey = (typeof ORDRA_PERMISSIONS)[number]['key'];
