import type { ReactNode } from 'react';
import {
  BellOutlined,
  CodeOutlined,
  DatabaseOutlined,
  CalendarOutlined,
  BlockOutlined,
  CheckSquareOutlined,
  DashboardOutlined,
  KeyOutlined,
  PlayCircleOutlined,
  SettingOutlined,
  SafetyCertificateOutlined,
  TeamOutlined,
  UnorderedListOutlined,
  WalletOutlined
} from '@ant-design/icons';

export type ProjectNavigationItem = {
  key: string;
  icon: ReactNode;
  ownerOnly?: boolean;
};

export const projectMainNavigation: ProjectNavigationItem[] = [
  { key: 'overview', icon: <DashboardOutlined /> },
  { key: 'checks', icon: <CheckSquareOutlined /> },
  { key: 'api-import', icon: <CodeOutlined /> },
  { key: 'shared-blocks', icon: <BlockOutlined /> },
  { key: 'suites', icon: <UnorderedListOutlined /> },
  { key: 'runs', icon: <PlayCircleOutlined /> },
  { key: 'schedules', icon: <CalendarOutlined /> }
];

export const projectConfigurationNavigation: ProjectNavigationItem[] = [
  { key: 'environments', icon: <WalletOutlined /> },
  { key: 'variables', icon: <CodeOutlined /> },
  { key: 'authentication', icon: <KeyOutlined /> },
  { key: 'connections', icon: <DatabaseOutlined /> },
  { key: 'ci', icon: <CodeOutlined /> },
  { key: 'security', icon: <SafetyCertificateOutlined /> },
  { key: 'alerts', icon: <BellOutlined /> },
  { key: 'settings', icon: <SettingOutlined /> },
  { key: 'members', icon: <TeamOutlined />, ownerOnly: true }
];
