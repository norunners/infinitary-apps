# Linux packages

Infinitary is packaged for Linux on x64 and arm64 as one package for each supported system and an AppImage for every other Linux (captain's install answer on FI3-1432: "per-system packages plus AppImage"; widened to ARM64 on INF-9050).
This page is how the packages are made and checked.
Every alpha and stable publishes them at the configured public destination beside the Mac ZIP and disk image, with their checksums, and installed Linux apps update from them (`docs/alpha.md` "Builds by system and chip" and "Updates on Linux").

## What is built

`linux-packages.yml` builds them from one chip-aware `electron-builder.linux.yml` (which extends `electron-builder.yml`): x64 on Ubuntu 24.04 and arm64 on GitHub's hosted `ubuntu-24.04-arm`.
For x64, the packages are:

| System | Package | Made by |
| --- | --- | --- |
| Ubuntu 24.04 and 26.04 | `infinitary-<version>-linux-amd64.deb` | electron-builder |
| Fedora and openSUSE | `infinitary-<version>-linux-x86_64.rpm` | electron-builder |
| Arch and Omarchy | `infinitary-bin`, or `infinitary-alpha-bin` for an alpha | `packaging/linux/aur/PKGBUILD.in` |
| NixOS | `infinitary`, or `infinitary-alpha` for an alpha | `packaging/linux/nix/package.nix.in` |
| Any other Linux | `infinitary-<version>-linux-x86_64.AppImage` | electron-builder |

For arm64, electron-builder builds `infinitary-<version>-linux-arm64.deb`, `infinitary-<version>-linux-aarch64.rpm` and `infinitary-<version>-linux-arm64.AppImage` (using electron-builder's static AppImage runtime `toolsets.appimage=1.0.3`, since its legacy FUSE 2 arm64 runtime links against unversioned `libz.so`), and `scripts/linux-recipes.ts` renders the Arch (`aarch64`) and Nix (`aarch64-linux`) recipes from the arm64 Ubuntu package.
The Fedora package also serves openSUSE, so each of its requirements names a package or capability both systems provide: where their names differ it lists both, such as `(mesa-libgbm or libgbm1)` for GBM, which openSUSE ships as `libgbm1`.
The package carries no signature, so openSUSE's zypper installs it from a file only with `--allow-unsigned-rpm`, which the app's own update passes (`src/core/update/rootInstall.ts`) and the install page tells a person to type.
Every alpha and stable release publishes the arm64 Ubuntu package, Fedora package, AppImage, Arch recipe and Nix package beside the x64 files and lists them under `linux` → `arm64` in the builds file, so installed arm64 copies update inside the app or from their update notice.

The app installs to `/opt/infinitary` with the command `infinitary`.
Every package names Infinitary's website, `https://getinfinitary.com/`, as its homepage: the Ubuntu package's `Homepage` and the Fedora package's `URL` come from `extraMetadata.homepage` in `electron-builder.linux.yml`, since electron-builder otherwise names the source repository instead of the website, and the Arch recipe's `url` and the Nix package's `meta.homepage` are in their templates.
Each package names itself in the app's resources folder, `resources/package-type` (`deb`, `rpm`, `arch` or `nix`), which the update notice reads to know how this installation updates; the deb and rpm get theirs from `packaging/linux/package-type/` through electron-builder's `fpm` option, and the AppImage is told by its runtime instead.
The install folder takes the package's name rather than the app's because Chromium splits a sandbox-helper path that holds a space; people read "Infinitary" in the desktop entry.
The desktop entry's icon, `infinitary`, is one picture for each application size the hicolor icon theme's index lists, 16 to 512 pixels, from `packaging/build/linux-icons/`, which electron-builder installs as `/usr/share/icons/hicolor/<size>x<size>/apps/infinitary.png`.
A desktop looks for an icon only in the size folders that index lists, and none lists 1024x1024, so a lone 1024-pixel picture leaves the dock and search with a generic icon (issue #1169).
`scripts/render-app-linux-icons.mjs` makes the set from `packaging/build/icon.png`, and `tests/app-icon.test.ts` holds what electron-builder resolves from `linux.icon` to those sizes and to the app's own picture.
Each package carries only Linux's own speech library and koffi's Linux addon, unpacked from the archive.
The electron fuses are the Mac's (`docs/architecture.md` section 4).
The build rebuilds no native module for Electron (`npmRebuild: false` in `electron-builder.linux.yml`).
The one native module the app ships with a `binding.gyp`, better-sqlite3, carries Node-API builds for Linux x64 and arm64 that Electron loads as they are, and its `binding.gyp` builds nothing beside those builds.
So a rebuild would only download Electron's headers to build nothing, and that download fails when the network stalls for half a second.
Its client, node-gyp, gives each of the server's IPv4 addresses a quarter of a second (Node's address-family autoselection), the IPv6 addresses fail at once on a machine with no IPv6 route, such as the PC's virtual machines, and it does not try again after a connection times out.
`tests/linux-native-modules.test.ts` holds every production dependency with a `binding.gyp` to a Node-API build of its own for Linux x64 and arm64, since one built for a single Node's ABI would load in Node and fail in the packaged app, and checks that `electron-builder.linux.yml` keeps only the target chip's Linux glibc native files.

## The old program path

Infinitary's packages take the place of `firstmate-3000`, the package of Firstmate 3000, the app's earlier name.
The Ubuntu and Fedora packages each replace, conflict with and provide `firstmate-3000`, through electron-builder's `fpm` option in `electron-builder.linux.yml`: the Ubuntu package's `Replaces`, `Conflicts` and `Provides`, and the Fedora package's `Obsoletes`, `Conflicts` and `Provides`.
So apt or dnf, given the Infinitary package where `firstmate-3000` is installed, takes that package away and installs this one, as an older app does with an update it offers (`src/core/update/linuxInstall.ts`).
Firstmate 3000's package put its program at `/opt/firstmate-3000/firstmate-3000` and its command at `/usr/bin/firstmate-3000`, and an older app starts again from the program it ran from once it installs an update.
So the install script leaves both paths as links to `/opt/infinitary/infinitary`: an older app that installed this package starts Infinitary, and so does what an older app set up to start at login or in the background.
The install script is electron-builder's own with this step and the ones below added, and its command link and sandbox helper test changed (`packaging/linux/scripts/after-install.tpl`); this step leaves a path alone while it still leads to a program elsewhere.
On Ubuntu dpkg runs it once the replaced package is gone, but on Fedora rpm runs it before it takes the replaced package away, which deletes both paths, so the Fedora package makes the links again in `%posttrans`, once its whole transaction is done (`packaging/linux/scripts/rpm-posttrans.sh`).
The removal script (`packaging/linux/scripts/after-remove.tpl`) takes the links away on a removal alone, never on an upgrade, and only while they still lead into `/opt/infinitary`.
`scripts/check-linux-package.sh` checks that both paths lead to the installed program after each Ubuntu and Fedora install.
No check installs a package over Firstmate 3000's yet: each installs on a clean system ("The checks").

## Your own command

Each package puts the person's own command on everyone's search path, so a script runs `infinitary-axi` by its short name (`docs/axi-commands.md`, "Infinitary from your terminal"), and its old name `infinitary-inbox-axi` until the captain retires it.
The Ubuntu and Fedora install script links `/usr/bin/infinitary-axi` and `/usr/bin/infinitary-inbox-axi` to the same names in `/opt/infinitary/resources/axi-bin`, leaving a path alone while it holds something not of this package's, and the removal script takes each link away on a removal alone while it still leads into `/opt/infinitary`.
The Arch package owns the same links, and the Nix package links them in its `bin` to the commands in its `lib/infinitary/resources/axi-bin`.
Settings reads the `/usr/bin/infinitary-axi` link as linked; the Nix link is on the person's path but Settings does not look for it, so it offers the full path.

## Arch, Omarchy and NixOS

The Arch recipe and the Nix package install each chip's Ubuntu package (x64 or arm64), so the two systems run the same bytes as Ubuntu.
`node scripts/linux-recipes.ts render --version <version> --deb <file> --out <dir>` fills their templates with the version, the Ubuntu package's name, its download address and its checksum.
The address comes from `packaging/release-source.json` and the version's `releases/v<version>/` directory on `downloads.getinfinitary.com`, independently of Homebrew (`docs/alpha.md`).
Before storage is configured, release publication selects `RECIPE_HOST=tap` so the recipes and newly installed copies still use the public tap's downloads.
An alpha's Arch version swaps its hyphen for an underscore, as Arch versions take none, and the stable and alpha packages conflict, so only one is installed.
Each recipe takes its channel's package names, the version's own by default, and a release renders alpha's for a stable version too, for when stable is handed to alpha.
Each writes `resources/update-channel.json` with its channel and version beside the app, so its update notice follows its own channel.
Each Arch package provides `infinitary` and `firstmate-3000`, conflicts with `infinitary`, `firstmate-3000` and the other channel's package, and replaces `firstmate-3000` and its own channel's Firstmate 3000 package, `firstmate-3000-bin` or `firstmate-3000-alpha-bin`.
Firstmate 3000's Arch packages provided `firstmate-3000`, so pacman asks to remove the installed one when the Infinitary package is installed; `replaces` acts only on a repository's upgrade, and these recipes install from a file.
The Arch package also owns links at the old program path, `/opt/firstmate-3000/firstmate-3000` and `/usr/bin/firstmate-3000`, to its program ("The old program path").
The Nix package's main program is `infinitary`, and its `bin` links `firstmate-3000` to it.
NixOS has no `/bin/bash`, so a crewmate's commands (`posixBash` in `src/core/jobs/jobManager.ts`) and `infinitary-load-axi run` (`resources/axi-bin/infinitary-axi` and `scripts/load-supervisor.c`) run in `/bin/bash` where there is one and otherwise in the bash on the search path, which the person's login shell gives with the system profile; with none, a command answers that bash is needed without running.
A Claude crewmate's crew shell also looks in NixOS's system profile and on the search path, in its own order (`docs/claude-client.md`, "A crewmate's shell").
Nix has no way to say that one package replaces another: `nix-env` refuses to install the Infinitary package beside Firstmate 3000's, whose `firstmate-3000` command it shares, until `nix-env -e` takes the older one away.
Omarchy is Arch with its own desktop, so it takes the Arch recipe.
The Nix package builds against nixpkgs' own libraries with `autoPatchelfHook`, and its wrapper puts its own git on the search path.
Never edit a rendered copy by hand.

## Git

Linux ships no git of its own (`src/core/workspace/bundledGit.ts`): the crew works through the system's.
The Ubuntu, Fedora and Arch packages require `git`, so the system's installer brings it, and the Nix package wraps its own.
An AppImage cannot require anything, so the app asks instead (below).

## Xvfb

Running work for another computer, the app draws its hidden windows on a display of its own (`docs/helper.md`, "No screen needed"), so each package requires Xvfb: `xvfb` for Ubuntu, `xorg-x11-server-Xvfb` for Fedora, `xorg-server-xvfb` for Arch and Omarchy, and the Nix package puts nixpkgs' `xvfb` on its wrapper's search path.
An AppImage cannot require it: its work draws on an X session's display while there is one, and with neither it says to install Xvfb.

## Secrets confirmation

The Ubuntu and Fedora packages own `app.infinitary.secrets.approve.policy` under `/usr/share/polkit-1/actions/`; the Arch recipe carries that file from the Ubuntu package, and the Nix package carries it under its own `share/polkit-1/actions/`.
The Linux packager's `beforePack` hook (`packaging/linux/prepare-policy.mjs`) stages the policy with mode `0644` before either package reads it, so the checkout's permissions cannot grant group or other write access.
Both packages install it as root; the installed-package check verifies that ownership and rejects group or other write access.
Its active-session default is `auth_self`, never a retained authorization; inactive and other sessions receive `no`.
Secrets reads that `no` without a dialog, so an install used from a remote desktop, over SSH or in a background session counts as unable to confirm ([Secrets](secrets.md), "On a computer that cannot confirm you").
A local session with no polkit authentication agent, such as a console or a desktop that runs none, counts as unable to confirm too, since polkit has no way to ask there.
The policy adds no password-free approval and changes no system lock behavior.
The Ubuntu, Fedora and Arch packages require polkit, and the Fedora package also names libsecret explicitly; the Nix wrapper puts libsecret and GLib on the native module’s library search path, not only the executable’s runtime dependency list.
On NixOS, `security.polkit.enable` and Infinitary in `environment.systemPackages` make the action available through the system profile; installing only into a user profile does not register the system action.
An AppImage cannot install a system policy, so local Secrets confirmation stays unavailable where the action is absent.
A desktop authentication agent is still needed to ask the person, and package contents alone do not prove a live confirmation or change the [Secrets custody boundary](secrets.md).
The Nix installed-package journey loads `libsecret-1.so.0` through the installed package's Koffi module with the launched wrapper's library search path and resolves `void *secret_service_get_sync(int, void *, void *)` without invoking it.
The native-module check uses Node from the same resolved nixpkgs source as the package, not the runner's Node, and verifies that both processes loaded the same Nix libc.
The check leaves the package's executable, library settings, sandbox and disabled Node inspector as built.
This checks native lookup, not Secret Service custody or human authentication.
The installed-package check parses the installed policy and checks its ownership and fresh-confirmation defaults; native custody and human confirmation have separate checks.

## A secret store

Secrets keeps its keys in the session's secret store (`docs/secrets.md`), and a computer with none cannot keep a secret.
So each package names the stores its system's package manager knows, GNOME Keyring first: the Ubuntu package recommends `gnome-keyring | kwallet6 | libkf5wallet-bin | keepassxc-full | keepassxc (<< 2.7.7)`, the Fedora package carries `(gnome-keyring or kf6-kwallet or keepassxc)` as a weak dependency and suggests `gnome-keyring`, and the Arch recipe lists `gnome-keyring`, `kwallet` and `keepassxc` as optional dependencies.
KWallet's store is `kwallet6` on Ubuntu 26.04 and Debian 13 and `libkf5wallet-bin` on Ubuntu 24.04.
Debian splits KeePassXC from 2.7.7 into `keepassxc-full` and `keepassxc-minimal`, whose minimal build has no Secret Service, so only the full build or an older unsplit `keepassxc`, such as Ubuntu 24.04's, counts as a store.
By default apt installs recommended packages and takes the first alternative only when none is installed, so a computer with no store gets GNOME Keyring, and one with KWallet's store or KeePassXC's full build gets nothing new.
An rpm `or` ranks no provider, so the Fedora package also suggests GNOME Keyring, which dnf reads as the provider to prefer when it installs the weak dependency and never installs on its own.
This is a default, not a guarantee: a system with recommended packages or weak dependencies turned off installs no store, and a store installed outside the package manager, such as KeePassXC's AppImage, is invisible to it, so the package manager adds GNOME Keyring beside it.
Arch's pacman installs no optional dependency; it lists them after the install.
The Ubuntu package keeps `libappindicator3-1`, electron-builder's own recommendation, which naming `recommends` replaces, and the Fedora package names its weak dependency and suggestion with fpm's `--rpm-tag`, since fpm writes no rpm Recommends or Suggests of its own.
The Nix package recommends nothing, since Nix has no such relation.
A store that is installed but turned off, such as KeePassXC's with its Secret Service integration turned off, is still the person's to turn on.
The installed-package check reads the Ubuntu package's `Recommends`, the Fedora package's weak dependency and suggestion and each of the Arch package's optional dependencies.
On Ubuntu and Fedora it then installs the package with `scripts/linux-store-case.sh`, which prints the stores installed before and after, with recommended packages and weak dependencies on as a person's system has them.
The helper refreshes the package lists first, and a list it cannot download fails the case, so an archive that does not answer is never read as a store the system does not package.
The check names each case's own store package for its release, and compares the package the helper put there first and both lists with the expected ones, so a store already there, one the install took away, or a missing or mislabeled record fails it.
With no store the install must add GNOME Keyring alone, with KWallet's store or KeePassXC's full build it must add none, and with only KeePassXC's minimal build it must add GNOME Keyring; that case must run on every Ubuntu release but 24.04, which keeps KeePassXC whole.
The no-store case is the check's own container, which the journey then runs on, and each other case runs in a throwaway container of the same image.
On Ubuntu every case's container keeps apt's package lists, the packages it downloads and its mirror list in one folder of the runner's, so the first case downloads them and a later case downloads only the store it puts there first and what that store needs.

The Ubuntu package depends on `libfuse2t64 | libfuse2` so a joined worker whose user's systemd can create a user namespace can run the AppImage it receives from its home.
The package remains installed when that worker changes to its own copy (`docs/devices.md`, "Keeping a copy on a Linux package computer").

## The sandbox

Chromium's sandbox stays on in every package wherever it can start: no package, desktop entry or AppImage names `--no-sandbox` in how it is started, and only a launcher adds it, where the sandbox cannot start.
On Ubuntu 24.04 and newer, which restrict user namespaces, the Ubuntu package's install script loads electron-builder's AppArmor profile that allows them.
The profile follows the package's program and every program it starts, never a unit the user's systemd starts, so a joined worker there keeps no AppImage of its own (`docs/devices.md`, "Keeping a copy on a Linux package computer").
Elsewhere it tests user namespaces as a person, with a uid map (`runuser -u nobody -- unshare -Ur true`), as Chromium makes them; where that fails and no profile loaded, it makes the sandbox helper setuid instead.
The test runs as a person because a privileged container on a system that restricts user namespaces lets root make one but no other user, while its setuid helper works.
Fedora, Arch and NixOS allow user namespaces, so the Arch recipe and the Nix package keep the helper an ordinary program.
An AppImage's launcher turns the sandbox off on a system where it cannot make a user namespace, so the app asks there too.

Chromium aborts before any of the app's own code runs when it can make neither its namespaces nor its setuid helper's.
A container with Docker's defaults shows both: its seccomp filter refuses user namespaces and its root lacks `CAP_SYS_ADMIN`, so the setuid helper cannot make namespaces either.
So the Ubuntu, Fedora and Arch packages' command, `/usr/bin/infinitary`, leads to a launcher, `/opt/infinitary/resources/launcher/infinitary`, rather than to the program itself.
Its template is `packaging/linux/launcher/infinitary`; the build fills in the package's version (`packaging/linux/prepare-policy.mjs`), and the launcher answers `--version` and `-v` with it before Chromium starts, as the app has no version command.
It keeps the sandbox on where the person can make a user namespace (`unshare -Ur true`), where the system restricts them and the package's AppArmor profile is installed, or where the helper is setuid root, may gain `CAP_SYS_ADMIN` and is not held by `no_new_privs`; anywhere else it adds `--no-sandbox`, and the app says its sandbox is off ("What the app checks at start"), in words of its own for a package, since an AppImage's words point to the package.
The person's own starts lead to the launcher too: the menu entry, the login entry, the run agent the window starts and `start-at-boot`'s service (`appLauncher` and `packageLauncher`, `src/core/helper/launcher.ts`).
The install script points the menu entry at the launcher, as electron-builder writes the program itself there and refuses another `Exec`, and the Arch recipe does the same; `dpkg --verify` and `rpm -V` therefore name the entry as changed.
Work for another computer and the devices' commands still start the program itself, since the devices' rule refuses a computer without the sandbox (`docs/devices.md`); so do Firstmate 3000's program path and the Nix package, which wraps the program.
`scripts/check-linux-package.sh` checks that the Ubuntu, Fedora and Arch menu entries start the launcher, and runs the Ubuntu package once more in an unprivileged container, with Docker's defaults, where the sandbox cannot start, and requires `--version` to answer with the package's version and a run to say its sandbox is off and start; only what comes before the run's stop line is judged.
It stops that run as the app's own service does, by a signal to the app's process alone: a signal to the whole process group also ends Chromium's zygote, and Chromium can then abort, as its GPU process cannot start again, before the app writes its stop line.
A computer added by its address on any other Linux system gets the AppImage, with nobody there to ask, so the home refuses to add one where the sandbox would be off and points to the package and a link instead (`docs/devices.md`, "Adding, step by step").
The command for another computer gets the AppImage too, so on such a computer it stops before it asks or gets anything, with the same pointer to the package and a link (`docs/devices.md`, "Joining by a command").
Ubuntu 24.04 and 26.04 added by address get this package instead: the home installs it over SSH, so the profile loads and the sandbox stays on (`docs/devices.md`, "The Ubuntu package").

## What the AppImage needs

An AppImage carries Electron and none of the system's libraries.
Its runtime is FUSE 2's: it opens `libfuse.so.2` and mounts itself with `fusermount`, so a system with only FUSE 3's library cannot start it; `scripts/check-linux-package.sh` runs it unpacked instead (`APPIMAGE_EXTRACT_AND_RUN=1`), since a container has no FUSE.
Electron's program is linked against GTK 3 and the libraries GTK is built on, NSS, GBM, ALSA and libudev, which a desktop has and a server often lacks.
A computer added by its address gets the AppImage with nobody there to install them, so the look reads the dynamic linker's list (`ldconfig -p`) for each and refuses before anything is sent, naming the packages for that system (`docs/devices.md`, "Adding, step by step").
The list is `APPIMAGE_LIBRARIES` in `src/core/devices/farSystems.ts`, read from Electron's program (`readelf -d`); read it again when Electron changes.
A system whose list cannot be read, such as NixOS, which keeps none, is not refused for it.

## What the app checks at start

An installed Linux app checks two things before it opens its window (`src/main/linuxStartup.ts`):

- git is on its search path;
- Chromium's sandbox is on.

When either is missing it asks in a system dialog, Quit by default or Open anyway, saying what to install or which package to use.
A Mac and a run from source never ask, and the app started by a command says them instead of asking (`docs/run.md`).

## The checks

`linux-packages.yml` runs on request and inside every release, where `release.yml`'s `linux` job calls it with the release's source commit and version.
There it builds with the notes job's verified catalog and the release's diagnostics settings, and verifies the packaged catalog, as the Mac build does.
Each job takes the workflow's local actions, and the script the package check runs, from a sparse checkout of the workflow's own commit in `.release-tooling`, and runs them against the source: a stable's source is its alpha's commit, which may predate an action the workflow uses (`tests/release-workflows-linux-actions.test.ts`).
The build reads Electron's zip from the Electron download step's cache through that checkout's reader, `.github/actions/electron-download/zips.mjs`, so electron-builder asks GitHub's release server for nothing the cache holds (`docs/testing.md`, "Downloads from GitHub's release server").
No pull request starts it, so the package checks run once for a change rather than on each push (INF-2834).
A task whose change edits how the packages are made requests it once, at its final version, as it requests its edited journeys (`docs/testing.md`, "What a task branch requests").
These files make the packages: `electron-builder.yml`, `electron-builder.linux.yml`, `packaging/linux/`, `packaging/build/linux-icons/`, `scripts/check-linux-package.sh`, `scripts/linux-store-case.sh`, `scripts/apt-next-mirror.sh`, `scripts/package-check-attempts.sh`, `scripts/linux-package-sums.ts`, `.github/actions/linux-packages/`, `.github/actions/electron-download/zips.mjs`, `.github/actions/electron-builder-tools/`, `scripts/linux-recipes.ts`, `src/main/linuxStartup.ts`, `tests/installed/`, `playwright.installed.config.ts` and the workflow itself.
The build job restores the tools electron-builder downloads from GitHub's release server - the AppImage tools, 7-Zip and fpm - from the Actions cache, and keeps them there after the build, even one that failed partway (`docs/testing.md`, "Downloads from GitHub's release server").
It keeps the packages, the two rendered recipes and `SHA256SUMS` as the run's `linux-packages` (x64) and `linux-packages-arm64` (arm64) artifacts, for one day on request and three days in a release; the workflow itself uploads them nowhere else, and only a release's upload job, once every check passed, uploads the files it checked, which its publication job fetches back and checks before switching anything.
`SHA256SUMS` lists the packages and both recipes, and the build job also passes that list on as its `sums` output.
Each check job fetches the artifact through `.github/actions/linux-packages`, which compares its copy with the build's own list before anything is installed (`scripts/linux-package-sums.ts`).
The action fetches an earlier run's artifact instead when a job names that run and a token that reads it, as the WSL computer below does.
A copy with a missing or differing file is fetched once more, and a second damaged copy fails the job, naming each file and whether the download step stopped before it finished, rather than leaving apt or dnf to fail on a cut-short package.
A fetch usually takes a minute or two, but one can run far slower than the same job's others, so each job gives the action ten minutes and runs it once more from the start after a try that ran out or failed.
A release's upload job, and a rehearsal's publication job, fetch both artifacts through the same action, against the lists `linux-packages.yml` hands its caller as its `sums` and `sums_arm64` outputs, before they render or publish anything, so a cut-short download never publishes with a `SHA256SUMS` made from it.
They take the action and its script from the workflow's own commit, as they take the launch gate (`docs/alpha.md`), since a stable checks out an older alpha's commit.
`scripts/check-linux-package.sh` then installs each one the way a person would, one job a system:

- the Ubuntu package with apt on Ubuntu 24.04 and 26.04 machines themselves, AppArmor's restriction on user namespaces left on;
- the Ubuntu package with apt in clean `ubuntu:24.04` and `ubuntu:26.04` containers;
- the Fedora package with dnf in a clean `fedora:latest` container;
- the Fedora package with zypper in clean `opensuse/tumbleweed:latest` and `opensuse/leap:16.0` containers, allowing its missing signature as a person must;
- the Arch recipe, built with `makepkg` and installed with `pacman`, in a clean `archlinux:latest` container;
- the AppImage in a clean `fedora:latest` container with a desktop's libraries and no git, where it must ask for git and quit when told to, and then, with git installed, the journey below; the check finds, photographs and answers that question with xdotool and ImageMagick from the same container's packages;
- the Nix package, built with `nix-build` against nixos-26.05 and run from the Nix store on the runner.

On arm64 (`build-arm64` and `check-arm64`, always on GitHub's hosted `ubuntu-24.04-arm`), the same journey runs on the Ubuntu 24.04 machine with AppArmor's restriction on, `ubuntu:24.04` and `ubuntu:26.04` containers, a `fedora:latest` container, an `opensuse/tumbleweed:latest` container, a `menci/archlinuxarm:latest` container (since Arch's official image is x64 only), the AppImage in a `fedora:latest` container, and Nix on the runner.

Every job runs on the label the repository variable `LINUX_RUNNER` names, the PC's fresh virtual machines, and the 26.04 machine on that label with `-2604` (`shell-pc-linux-2604`); with the variable unset, each runs on GitHub's hosted Ubuntu of its release (`docs/testing.md`, "Notes").
A publishing release uses `RELEASE_LINUX_PACKAGES_RUNNER` for the build and checks when set, adding `-2604` for the Ubuntu 26.04 host check.
A rehearsal or an unset release variable keeps every job on GitHub's hosted Ubuntu, whatever `LINUX_RUNNER` says (`docs/testing.md`, "A release's hosted machines").

The runner itself needs only Xvfb for the virtual screen, which GitHub's hosted Ubuntu images hold, so on them no check downloads anything from the runner's own mirrors for it (`docs/testing.md`, "The runner's automatic updates").

A container stands in for a clean copy of its system.
A clean Ubuntu image fetches from Ubuntu's main archive, which a hosted runner reaches across the internet and which can slow to a few hundred kB/s or stop answering while a mirror in the runner's own cloud serves the same packages at more than 10 MB/s.
Each Ubuntu case downloads nearly 200 MB, so the Ubuntu containers try mirrors in order through apt's mirror list: the runner's own, which GitHub's hosted images list in `/etc/apt/apt-mirrors.txt` (Azure's on most runners, a regional EC2 mirror on some); then Azure's, so a runner whose own mirror fails with the archive, as an EC2 mirror can, still has one in another cloud; and the image's own archive last.
HTTPS mirrors are left out, since a clean image has no certificates to check them, and apt checks every list's signature either way.
The archive's own names also lead to several hosts that can disagree for hours after a publication, so apt may read a list from one host and get 404 for a package it names from another.
The main archive holds x64 for every release and arm64 from Ubuntu 26.04 on, so the arm64 `ubuntu:26.04` container takes the same mirrors as x64; the arm64 `ubuntu:24.04` container fetches from Ubuntu Ports, which none of them carries, so it keeps its image's own sources.
But apt's mirror method moves to the next mirror only when one fails, and a mirror can keep answering at a hundred kB/s, as a runner's own EC2 mirror did for two hours.
So every download in a case goes through `scripts/apt-next-mirror.sh`, which ends apt when a minute brings less than 1 MiB a second, drops the mirror in use and runs apt again from the next; it never drops the last mirror.
Each install first downloads with `--download-only` through it, then installs with nothing left to download, so unpacking is never read as a slow mirror.
It runs privileged so Chromium can make its sandbox's namespaces, and the runner lifts Ubuntu's restriction on user namespaces for it, as Fedora, openSUSE, Arch and NixOS have none; the Ubuntu machine jobs keep the restriction and the package's own profile.
It shares the runner's shared memory (`--ipc host`), as an app shares its computer's: Chromium keeps the window's frames and pictures in `/dev/shm`, and the journey needs nearly 58 MiB there, within a few MiB of Docker's own 64 MiB, where a copy that finds no room makes the browser stop the GPU process and the window's screenshot fail.

Each zypper, dnf and pacman call in the install checks, including Fedora's store cases and the AppImage's dependencies, runs under a five-minute limit inside its container.
The check retries once after a failed or timed-out call and fails if the retry fails; it does not treat a failed Fedora query as a missing store.
The download hosts of openSUSE, `download.opensuse.org` and `cdn.opensuse.org`, send each file on to a mirror they list for it, and a listed mirror can answer 404 for a file the repository's own index names while the hosts keep sending the same country to it for five minutes.
So before a zypper retry the check points every openSUSE repository at `downloadcontent.opensuse.org`, which serves the same files itself, in the repositories' own files and in the index of Leap's openSUSE service, which rewrites them on every zypper call (`scripts/package-check-attempts.sh`); the first try reads the repositories the image ships, as a person's would.
A pacman call the limit ends leaves its database lock, `/var/lib/pacman/db.lck`, behind, since pacman catches only SIGINT and SIGHUP, and a retry would stop at once on that lock.
So before a pacman retry after the limit ended the call, the check removes that lock; the limit signals the call's whole process group, so nothing of the ended call still holds it.
A slow mirror is what runs a pacman call past the limit, and pacman moves to the next mirror only when one fails: Arch Linux ARM's `mirror.archlinuxarm.org` sends most requests from GitHub's hosted runners to one mirror, which has served a few hundred kB/s while the others it lists served 10 MB/s.
So that retry first times a download of the extra database from each mirror the image lists, without following redirects, and puts the fastest first in the mirror list, which the retry and every later pacman call in the container read; until a call runs past the limit, pacman reads the mirrors the image ships.
The install, open and crew-turn step has a 30-minute limit on x64 and arm64, separate from the artifact fetch.

On each, `tests/installed/installed-package.spec.ts` opens the installed app as its desktop entry does, on the runner's virtual screen with a throwaway HOME, profile and mock model provider (`playwright.installed.config.ts`, never the journey suite's).
The release's fuses turn off the Node inspector Playwright's Electron launcher needs, so it reaches the window through Chromium's debugging port (`tests/installed/installedApp.ts`).
It checks that no process of the app runs with `--no-sandbox`, that the app reports the package's version, and that a crewmate takes a task on a project in a worktree the system's git made and reports.
Before it, on every system but the AppImage and Nix, the check reads the system's own hicolor index and requires each installed picture of the desktop entry's icon to sit in a folder the index lists, the 48-pixel one among them.
Each job keeps its pictures, the app's output and the results as its own artifact.
After the journey, the Ubuntu and Fedora containers check updates with no password (below) as a test account: the updater's files are root's alone with mode 755; the yes, given as the app gives it, writes a rule root owns with mode 440 that `visudo` accepts and that lets the account run the updater with its check word or a channel and a version and nothing else, while the yes refuses root, no account and an account whose name a sudoers line cannot hold; the updater refuses a word added after the version; Turn off removes it with no password; installing the package over itself, as an upgrade does, keeps the rule; removing the package removes a rule left on; and, installed again and allowed, the updater runs with no password, says a version not newer than its own is not newer, refuses a newer version the release source does not publish, and installs a published version newer than its own that is no longer its channel's newest, or with none its channel's newest, or says nothing is newer.

## Updates with no password

The Ubuntu and Fedora packages ship their own updater, `/opt/infinitary/resources/updater/infinitary-update`, and the command that allows it, `infinitary-allow-updates`, beside it, both root's and writable by nobody else (`packaging/linux/updater/`, staged by `packaging/linux/prepare-policy.mjs`).
Each package depends on `python3`, which runs the updater, since the app's own fuses turn off running it as Node.
A person gives one yes, and from then on the package's updates install with no password: from the app's Install, from a window controlling it from another computer, and, for a joined work computer, from its home's update by itself (`docs/devices.md`, "Updating").
Each installs only a version a person chose: the one clicked to install, or for a work computer its home's, which the home itself installs only on a click; nothing installs on its own from the release source, `apt` or `dnf`.

- **The yes.**
  `sudo /opt/infinitary/resources/updater/infinitary-allow-updates on`, run once at the computer, or the tick beside Install's password prompt, which runs the same command through `pkexec`.
  It writes `/etc/sudoers.d/infinitary-<account>` for the account that asked, never root, checked with `visudo` before and after it is moved into place and dropped when `sudo` would refuse it or does not read the folder.
  The rule lets that account run, with no password, `infinitary-update check`, `infinitary-update stable` or `infinitary-update alpha` followed by any words, which the updater itself checks, and `infinitary-allow-updates off`, and nothing else.
  The Version row, Devices beside a work computer's password update, a window's row for its home and `infinitary help run` each show the line with Copy.
- **What the updater trusts.**
  It takes two words, the channel and the exact version to install, or the one word `check`, which reads and installs nothing and exits 0, and refuses anything else.
  It reads from one place, the release source built into it as the package is built (`packaging/linux/render-updater.mjs`, from `packaging/release-source.json`): the version given's own release folder, which the strict version pattern keeps it inside, so no answer names an address.
  It empties its environment first, uses no proxy, follows no redirect and checks the system's certificates, so no argument or environment value changes where it downloads from.
  It installs only the version it was given, only when that version is newer than its own, and only that version's own package for this computer's chip and this package's kind (`releases/v<version>/infinitary-<version>-linux<ending>`, named as `scripts/linux-recipes.ts` names it), whose SHA-256 it reads from the `.sha256` the release publishes beside it; the release publishes both before the builds file names the version and keeps them once a newer one is out, so a computer that missed a version still catches up to it; only bytes matching that SHA-256 install; then the root install every update uses checks its own copy again (`rootInstallScript`).
  It says what happened on one line, `infinitary:installed=<version>`, `infinitary:current=<version> given=<version>` or `infinitary:problem=<why>`, and exits 0 once installed, 3 when the version given is not newer, 5 when the release source cannot be read (an answer other than the file or a 404), 6 when that version's release publishes no package for it (a 404, or a checksum line the release did not write), 7 when the download fails and 65 when the bytes do not match.
- **How the app reads it.**
  `sudo -n -k <updater> check` answers whether the account may run it with no password: the updater itself answers, so a password typed for `sudo` a moment ago never reads as the yes, nor does a rule `sudo` lists but would not run, and a read that takes over three seconds counts as no (`src/core/update/rootUpdater.ts`).
  An account whose own `sudo` needs no password reads as allowed too.
- **Turn off.**
  Settings → General's Turn off runs `sudo -n infinitary-allow-updates off`, which the rule itself allows; `sudo /opt/infinitary/resources/updater/infinitary-allow-updates off` does the same at the computer.
  A rule file the command did not write is left as it is.
- **Removal.**
  Removing the package removes every rule the command wrote (`packaging/linux/scripts/after-remove.tpl`), which each one's first line names; an upgrade keeps them.
- **Without the yes**, every route asks for the password as before (`docs/alpha.md`, "Updates on Linux").

`src/core/update/rootUpdater.program.test.ts` checks the updater as the package renders it, through `tests/fixtures/updater-harness.py`, which stands in only its network, the system's certificates, the root install, the chip and the package's kind: every installed, published and given version, channel, address, checksum and download it bounds, and 1,000 seeded sets of arguments and environment values.

## A WSL computer

`wsl.yml` makes a disposable WSL 2 computer on request, for a check that needs the Ubuntu package under Windows' own Linux kernel: Ubuntu 24.04 with systemd, where the app's sandbox and the AppImage meet WSL's user namespaces and FUSE.
No pull request, push or release starts it.
It runs on GitHub's hosted Windows Server 2025, which runs WSL 2 with nested virtualization; the PC's Windows 11 machines have neither.
It imports Ubuntu's own WSL image of 24.04, pinned by its SHA-256, turns systemd on with one standard user, `worker`, as the default, keeps that user's services running after logout, and installs the Ubuntu package with apt as a person would, so apt brings what the package depends on and nothing more.
The package comes from the `linux-packages` artifact of the run `packages_run` names, which must be a run of `linux-packages.yml` or `release.yml` requested in this project and must still keep it (one day on request).
The computer reads that run's `SHA256SUMS` from a download of its own, then fetches the artifact through `.github/actions/linux-packages`, which checks the copy against that list, as a check job's against the build's.
`scripts/wsl-computer.sh` does each step inside the computer, and the run's log prints only facts that name no home.

With `check`, the run's own source plays the home on the same computer: `check` names a file under `tests/wsl` without `.spec.ts`, which `playwright.wsl.config.ts` runs as root inside the computer, for at most `minutes`.
Once apt has installed the package, the computer clones the run's checkout into `/opt/infinitary-home` and installs its packages there with its own Node, pinned by its SHA-256, and the pnpm `package.json` names, which the worker's PATH never reaches, so the package meets only what apt installed.
Linux's Electron for that install comes from the Actions cache through `.github/actions/electron-download`, as every install's does.
`tests/wsl/wslComputer.ts` gives a check the stand-in home: the real pairing and connection on the computer's loopback, which pair the worker as a computer that runs work, as the Mac app pairs it, and list each contact that reaches it.
It also runs the script's `join` and `sample` phases as `worker`, and names the packages run's files, the Ubuntu package and the AppImage among them.
`tests/wsl/wsl-home.spec.ts`, the computer's own check, joins the package to that home by its one-use link, sees its work reach the home through the worker's own systemd with the sandbox on, and sees it leave once the home removes it; a check of the home's own part, such as an update, starts from the same steps.
The stand-in home is this computer's own loopback, so the run keeps the check's results and the computer's evidence as they are, as its `wsl-evidence` artifact, unless the request gives `evidence_key`.

With `home_link`, the package's own program joins the home that made the one-use link, answering the join's question with yes, and the computer keeps the work running and looks at it every 20 seconds: whether the service runs, whether it starts the package's program or a copy in the user's own folder, whether an AppImage is mounted, whether any process runs with `--no-sandbox`, and the package's version.
The wait ends when the home removes the computer (three looks in a row find no work after one that found it), when `minutes` run out (30 unless set, at most 180), or when the run is cancelled; the computer is recorded and removed either way.
`namespaces: blocked` makes a computer where no program can make a user namespace, by setting `user.max_user_namespaces` to 0 before the package installs: WSL's kernel runs no AppArmor, so Ubuntu's restriction is not there to turn on, and no namespace at all is what an unconfined program meets under it.

Joined by a link, what the computer keeps names the home, its name and addresses among it, and this project's run logs and artifacts are public.
So a run that joins needs `evidence_key`, the link is masked and read from the event file rather than written into a script, and the evidence leaves the computer only sealed for that key, as the run's `wsl-evidence` artifact, kept three days.
`scripts/wsl-evidence.sh key <folder>` makes the key on the computer that will open the evidence and prints its public half as the one line `evidence_key` takes; `scripts/wsl-evidence.sh open <private key> <artifact folder> <out folder>` opens the artifact there.
The evidence holds the join's words, every look at the work, and at the end the work's `installed.json` and its service's own `service.log`, the user's units, `work status`, the user's and the system's journals, apt's and dpkg's logs, the processes, and every AppImage and `installed.json` in the user's folder.

A check that needs one:

1. adds its file under `tests/wsl`, playing the home through `tests/wsl/wslComputer.ts`;
2. requests `linux-packages.yml` on its branch, and takes that run's ID;
3. requests `wsl.yml` on the same branch with `packages_run` and `check`, and `namespaces` or `minutes` when it needs them;
4. downloads `wsl-evidence`.

A check whose home must be a computer elsewhere, which this machine reaches, instead makes a throwaway home and its link for an Ubuntu package computer there, runs `scripts/wsl-evidence.sh key` in a folder of its own evidence, requests `wsl.yml` with `packages_run`, `home_link` and `evidence_key`, does the home's part while the run waits, and downloads `wsl-evidence` and opens it.

## A WSL computer on a PC of your own

`scripts/wsl-over-ssh.sh` makes the same computer on a Windows PC that runs WSL 2, from a computer that reaches the PC over SSH, such as a Mac on the same private network, so the home can be the Mac app itself and the evidence stays on the two computers.
It signs in as one standard user of the PC, with WSL already installed, and keeps everything in a folder `infinitary-wsl` in that user's own folder and a distribution of the same name, both of which `remove` deletes.
`INF_WSL_SSH_CONFIG` names an SSH config file to read instead of your own, such as one naming that user and its key.

- `check` says whether WSL 2 runs on the PC.
- `make` imports the Ubuntu image `wsl.yml` pins, checked by its SHA-256, and runs `scripts/wsl-computer.sh`'s `first` phase there.
- `hold` starts the computer and holds it running: WSL stops a distribution once no `wsl.exe` holds it, and the work's service with it.
- `install <folder>`, while `hold` runs, runs the `boot` and `install` phases, with the Ubuntu package and `SHA256SUMS` from a `linux-packages` artifact downloaded into `<folder>`.
- `join` reads the home's one-use link from standard input and hands it to the worker as a file only the PC's user can read, deleted once the join is done.
- `sample` looks at the work as a `wsl.yml` run does, and exits 3 once the home removed it.
- `fetch <folder>` records the computer and copies its evidence into `<folder>`.

The PC's SSH server may start cmd or Windows PowerShell, so each step there is one plain command line that both read alike.
Files cross with scp, since Windows PowerShell passes neither standard input nor an exit code unchanged.
The worker's phases start from root's session with `runuser`, as a `wsl.yml` check's do: WSLg mounts a folder of its own over a user's runtime directory at that user's first `wsl.exe` session, which hides the user's systemd from it.
WSL 2's own network reaches what Windows reaches.

The Mac app as the home is the isolated app `tests/e2e/launch.ts` starts, with `INFINITARY_STAND_IN_ADDRESSES` set to the Mac's address on the network the PC reaches, so its links name that address and it listens there (`docs/devices.md`).
A check there:

1. runs `check` and `make`;
2. keeps `hold` running until the end, and runs `install` with the packages run's artifact;
3. launches the isolated app and gives its link for a computer that runs work to `join`;
4. does the home's part, with `sample` for the computer's side;
5. runs `fetch` into its own evidence, then `remove`.

## Automatic startup for joined work

Infinitary sets up automatic startup through systemd on Linux, not through every Linux startup system.
A container or another unsupported startup arrangement can keep a successful join without automatic startup.
Devices reports that distinction without promising work at the next login; explicit startup and the kept join are described in [the helper manual](helper.md#in-the-background).
This does not configure container startup or add an adapter for another startup system.
