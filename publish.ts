
import { Octokit } from "@octokit/core";
import dotenv from "dotenv";
import fsAsync from "fs/promises";
import { exec as execCallback } from "child_process";
import axios from "axios";

function exec(command: string) {
  return new Promise<void>((resolve, reject) => {
    execCallback(command, (error) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });
  });
}

function isNewerVersion(candidate: string, current: string) {
  const parseVersion = (version: string) => {
    const match = version.match(/^v?(\d+)\.(\d+)\.(\d+)$/);

    if (!match) {
      throw new Error(`Invalid stable version: ${version}`);
    }

    return match.slice(1).map(Number);
  };

  const candidateParts = parseVersion(candidate);
  const currentParts = parseVersion(current);

  for (let i = 0; i < 3; i++) {
    if (candidateParts[i] > currentParts[i]) {
      return true;
    }

    if (candidateParts[i] < currentParts[i]) {
      return false;
    }
  }

  return false;
}

dotenv.config();

const octokit = new Octokit({
  auth: process.env.GITHUB_TOKEN,
});

(async () => {
  const deviconVersion = (
    await octokit.request("GET /repos/{owner}/{repo}/releases/latest", {
      owner: "devicons",
      repo: "devicon",
    })
  ).data.tag_name.replace(/^v/, "");

  const currentVersion = (
    await octokit.request("GET /repos/{owner}/{repo}/releases/latest", {
      owner: "devicons",
      repo: "react-devicons",
    })
  ).data.tag_name.replace(/^v/, "");

  if (!isNewerVersion(deviconVersion, currentVersion)) {
    console.log(`Version up to date (${deviconVersion})`);
    return;
  }

  if (!process.env.NPM_TOKEN) {
    throw new Error("NPM_TOKEN is required to publish.");
  }

  if (!process.env.GITHUB_TOKEN) {
    throw new Error("GITHUB_TOKEN is required to create the release.");
  }

  try {
    await fsAsync.writeFile(
      ".npmrc",
      `//registry.npmjs.org/:_authToken=${process.env.NPM_TOKEN}`
    );

    console.log(
      `New version available (${currentVersion} -> ${deviconVersion})`
    );

    console.log(" - Building");
    await exec("pnpm build");

    console.log(" - Publishing");
    await exec(
      `pnpm publish dist --non-interactive --new-version ${deviconVersion}`
    );

    console.log(" - Creating GitHub release");

    const releaseId = (
      await octokit.request("POST /repos/{owner}/{repo}/releases", {
        owner: "devicons",
        repo: "react-devicons",
        tag_name: `v${deviconVersion}`,
      })
    ).data.id;

    console.log(" - Creating distribution ZIP");
    await exec("zip react-devicons.zip dist -r");

    console.log(" - Uploading ZIP to GitHub release");

    await axios({
      url: `https://uploads.github.com/repos/devicons/react-devicons/releases/${releaseId}/assets?name=react-devicons.zip`,
      data: Buffer.from(await fsAsync.readFile("./react-devicons.zip")),
      headers: {
        Authorization: `token ${process.env.GITHUB_TOKEN}`,
        "Content-Type": "application/zip",
      },
    });

    console.log("All done!");
  } finally {
    await fsAsync.unlink(".npmrc").catch(() => {});
  }
})().catch((error: unknown) => {
  console.error("Publishing failed:", error);
  process.exitCode = 1;
});
