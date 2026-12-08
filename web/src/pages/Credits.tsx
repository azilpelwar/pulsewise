import { APP_NAME } from '@/brand';
import { ContentColumn, ContentSection, textLinkClass } from '@/components/ContentSection';
import { PageShell } from '@/components/ui';
import manifest from '@/vision/mediapipe.manifest.json';

/** Generated at build from node_modules (web/scripts/third-party-licenses.mjs): every licence and NOTICE in full. */
export const THIRD_PARTY_LICENSES_URL = '/licenses/third-party.txt';

/** The Apache License 2.0 notice for MediaPipe; the copyright line is the one in @mediapipe/tasks-vision's sources. */
export const MEDIAPIPE_NOTICE = `Copyright 2022-2023 The MediaPipe Authors.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.`;

const LIBRARIES: { name: string; by: string; license: string }[] = [
  { name: 'React and React DOM', by: 'Meta Platforms, Inc. and affiliates', license: 'MIT' },
  { name: 'React Router', by: 'React Training LLC', license: 'MIT' },
  { name: 'TanStack Query', by: 'Tanner Linsley', license: 'MIT' },
  { name: 'Zod', by: 'Colin McDonnell', license: 'MIT' },
];

/** Credits (CR-2.3): the pose model with its Apache 2.0 notice, the font, the icons, the libraries. Public, static. */
export default function Credits() {
  return (
    <PageShell title="Credits" description={`The work of others that ${APP_NAME} is built on.`}>
      <ContentColumn>
        <ContentSection id="mediapipe" title="MediaPipe Pose Landmarker">
          <p>
            Pose tracking uses MediaPipe Tasks Vision {manifest.tasksVisionVersion} and the Pose Landmarker
            (lite) model by Google, unmodified. Both are licensed under the Apache License, Version 2.0. The
            model and its runtime are served from this site and run in your browser.{' '}
            <a
              href="https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker"
              className={textLinkClass}
              rel="noopener"
            >
              About the Pose Landmarker and its model card
            </a>
          </p>
          <pre
            aria-label="MediaPipe licence notice"
            className="whitespace-pre-wrap [overflow-wrap:anywhere] rounded-ds border border-ds-border bg-ds-canvas p-4 font-mono text-[13px] leading-relaxed text-ds-text"
          >
            {MEDIAPIPE_NOTICE}
          </pre>
        </ContentSection>

        <ContentSection id="font" title="Inter typeface">
          <p>
            Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter). Licensed under the SIL
            Open Font License, Version 1.1, and shipped through Fontsource.
          </p>
        </ContentSection>

        <ContentSection id="icons" title="Line Awesome icons">
          <p>
            Icons from Line Awesome by Icons8, licensed MIT, shipped through react-icons (Copyright 2018
            kamijin_fanta, MIT).
          </p>
        </ContentSection>

        <ContentSection id="libraries" title="Libraries">
          <ul className="list-disc space-y-1 pl-5">
            {LIBRARIES.map((l) => (
              <li key={l.name}>
                {l.name}, {l.by} ({l.license})
              </li>
            ))}
          </ul>
          <p>
            The full licence and notice text of every package the app ships, including MediaPipe&apos;s NOTICE
            file, is in{' '}
            <a href={THIRD_PARTY_LICENSES_URL} className={textLinkClass}>
              the third-party licences file
            </a>
            .
          </p>
        </ContentSection>
      </ContentColumn>
    </PageShell>
  );
}
