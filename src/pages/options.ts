import { EXTENSION_VERSION } from '@/shared/constants.ts';
import { createPageHeader, createTopLeftLogo } from '@/shared/dom.ts';
import { callCore } from '@/shared/rpc.ts';
import type { RequiredSettingMap, Settings } from '@/shared/types.ts';

interface RadioChoice<V extends string> {
  settingValue: V;
  title: string;
  description?: string;
}

let optionCounter = 0;

function createRadioRow<K extends keyof RequiredSettingMap>(
  settingKey: K,
  groupName: string,
  choice: RadioChoice<RequiredSettingMap[K]>,
  currentSettings: Settings,
): HTMLDivElement {
  const inputId = `optionId${optionCounter++}`;
  const row = document.createElement('div');
  row.style.paddingBottom = '0px';
  row.style.marginLeft = '-5px';

  const input = document.createElement('input');
  input.style.cursor = 'pointer';
  input.id = inputId;
  input.type = 'radio';
  input.name = groupName;
  if (currentSettings[settingKey] === choice.settingValue) {
    input.checked = true;
  }

  input.addEventListener('click', () => {
    void callCore('setSetting', settingKey, choice.settingValue);
  });

  const label = document.createElement('label');
  label.style.fontSize = '14px';
  label.style.cursor = 'pointer';
  label.htmlFor = inputId;
  label.textContent = ` ${choice.title}`;

  const desc = document.createElement('div');
  desc.style.color = 'var(--text-color-weak)';
  desc.style.fontSize = '12.25px';
  desc.style.paddingTop = '4px';
  desc.style.paddingLeft = '30px';
  if (choice.description) {
    desc.textContent = choice.description;
  }

  row.append(input, label, desc);
  return row;
}

function createOptionGroup<K extends keyof RequiredSettingMap>(
  settingKey: K,
  headingText: string,
  choices: Array<RadioChoice<RequiredSettingMap[K]>>,
  currentSettings: Settings,
  footnote?: string,
): HTMLDivElement {
  const section = document.createElement('div');
  section.style.paddingBottom = '40px';
  section.style.maxWidth = '600px';

  const heading = document.createElement('div');
  heading.style.fontSize = '14px';
  heading.style.paddingBottom = '0px';
  heading.textContent = headingText;
  section.appendChild(heading);

  const groupName = `optionGroup-${settingKey}`;
  for (const choice of choices) {
    section.appendChild(createRadioRow(settingKey, groupName, choice, currentSettings));
  }

  if (footnote) {
    const note = document.createElement('div');
    note.style.fontSize = '12.25px';
    note.style.color = 'var(--text-color-weak)';
    note.style.paddingTop = '10px';
    note.style.paddingLeft = '0px';
    note.textContent = footnote;
    section.appendChild(note);
  }

  return section;
}

async function initOptions(): Promise<void> {
  const versionLabel = document.getElementById('versionLabel');
  if (versionLabel) {
    versionLabel.textContent = `Intabox version ${EXTENSION_VERSION}`;
  }

  const contentArea = document.getElementById('contentAreaDiv');
  if (!contentArea) return;

  const settings = await callCore('getSettings');
  settings.collapseLongGroups ??= 'true';

  contentArea.style.paddingTop = '0px';
  contentArea.style.paddingLeft = '0px';

  const body = document.createElement('div');
  body.style.paddingTop = '24px';
  body.style.paddingLeft = '36px';

  body.append(
    createOptionGroup(
      'restoreWindow',
      'When a tab group is restored, send the tabs to:',
      [
        { settingValue: 'newWindow', title: 'A new window, unless Intabox is the only tab in the current window' },
        { settingValue: 'newWindowAlways', title: 'Always a new window' },
        { settingValue: 'currentWindow', title: 'Always the current window' },
      ],
      settings,
    ),
    createOptionGroup(
      'pinnedTabs',
      'Pinned tabs:',
      [
        {
          settingValue: 'ignore',
          title: "Don't send pinned tabs to Intabox",
          description:
            "You can still manually send a pinned tab to Intabox by right clicking within the web page to access the Intabox menu, and then clicking 'Send only this tab to Intabox'",
        },
        { settingValue: 'allow', title: 'Allow pinned tabs to be sent to Intabox' },
      ],
      settings,
      "Note: A tab becomes 'pinned' when you right click on the tab and click 'Pin tab'. Intabox remembers whether a tab was pinned when you restore it.",
    ),
    createOptionGroup(
      'startupLaunch',
      'Startup:',
      [
        { settingValue: 'displayIntabox', title: 'Display Intabox whenever you start your web browser for the first time' },
        {
          settingValue: 'none',
          title: 'Do not open Intabox automatically',
          description: "To open Intabox manually, use the right click menu and choose 'Display Intabox'",
        },
      ],
      settings,
    ),
    createOptionGroup(
      'restoreRemoval',
      "On clicking 'restore all' or restoring a single tab:",
      [
        {
          settingValue: 'default',
          title: 'Open the tab(s) and remove them from your Intabox list',
          description:
            "You still can press ctrl, cmd or shift to restore the tab(s) without removing them from Intabox. If you set any of your tab groups as 'locked' then the tabs will not be removed from Intabox unless you unlock that tab group first.",
        },
        {
          settingValue: 'keep',
          title: 'Keep them in your Intabox list',
          description:
            "You can manually delete entries by hovering over them and clicking the X icon, or by clicking the 'delete all' button",
        },
      ],
      settings,
    ),
    createOptionGroup(
      'duplicates',
      'Duplicates:',
      [
        { settingValue: 'allow', title: 'Allow duplicates' },
        {
          settingValue: 'reject',
          title: 'Silently reject duplicates',
          description:
            'If Intabox already contains the URL of a tab, it will not be added again. This only applies when you click the Intabox icon or use the right click menu to send multiple tabs to Intabox. If you use the right click Intabox menu to send only a specific tab to Intabox, then the duplicate will be allowed for that specific tab.',
        },
      ],
      settings,
    ),
    createOptionGroup(
      'collapseLongGroups',
      'Long tab groups:',
      [
        {
          settingValue: 'true',
          title: 'Collapse groups with more than 10 tabs by default',
          description: 'Show the first 5 tabs, then use Show all to expand the group.',
        },
        { settingValue: 'false', title: 'Keep all groups expanded' },
      ],
      settings,
    ),
  );

  contentArea.append(createTopLeftLogo(), createPageHeader('Options'), body);
}

void initOptions();
