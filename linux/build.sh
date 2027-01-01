#!/bin/bash
# Collects RePressed with its own copies of Node, ffmpeg and uv, then makes the tarball and AppImage,
# and, where the tools exist, the .deb and Flatpak. Usage: linux/build.sh 1.0.0
set -euo pipefail
version=${1:-0.0.0}; node=v26.15.1; uv=0.14.0; ff=ffmpeg-n8.1-latest-linux64-lgpl-shared-8.1
id=io.github.metalmike17.RePressed; here=$(dirname "$(readlink -f "$0")"); root=$(dirname "$here"); dist=$root/dist; tmp=$dist/tmp; app=$dist/RePressed
rm -rf "$dist"; mkdir -p "$tmp" "$app/bin" "$app/licenses"; cd "$tmp"

get() { # url, list of checksums, name
  curl -fsSL --retry 3 -o "$3" "$1"; curl -fsSL --retry 3 -o sums "$2"
  grep -E "[ *]$3\$" sums | head -1 | sha256sum -c --quiet -
}
pinned() { curl -fsSL --retry 3 -o "$3" "$1"; echo "$2  $3" | sha256sum -c --quiet -; }
gh=https://github.com
get https://nodejs.org/dist/$node/node-$node-linux-x64.tar.xz https://nodejs.org/dist/$node/SHASUMS256.txt node-$node-linux-x64.tar.xz &
get $gh/BtbN/FFmpeg-Builds/releases/download/latest/$ff.tar.xz $gh/BtbN/FFmpeg-Builds/releases/download/latest/checksums.sha256 $ff.tar.xz; wait $!
get $gh/astral-sh/uv/releases/download/$uv/uv-x86_64-unknown-linux-musl.tar.gz $gh/astral-sh/uv/releases/download/$uv/uv-x86_64-unknown-linux-musl.tar.gz.sha256 uv-x86_64-unknown-linux-musl.tar.gz
pinned $gh/AppImage/appimagetool/releases/download/1.9.1/appimagetool-x86_64.AppImage ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0 appimagetool
pinned $gh/AppImage/type2-runtime/releases/download/20251108/runtime-x86_64 2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d runtime
for f in *.tar.*; do tar xf "$f"; done

cp node-$node-linux-x64/bin/node uv-x86_64-unknown-linux-musl/uv $ff/bin/ffmpeg $ff/bin/ffprobe "$app/bin/"
mkdir "$app/lib"; cp -a $ff/lib/*.so* "$app/lib/"   # ffmpeg looks for these next to its own folder
cp node-$node-linux-x64/LICENSE "$app/licenses/node.txt"; cp $ff/LICENSE.txt "$app/licenses/ffmpeg.txt"; curl -fsSL -o "$app/licenses/uv.txt" https://raw.githubusercontent.com/astral-sh/uv/$uv/LICENSE-MIT
printf 'RePressed includes unmodified copies of:\nNode.js %s, https://nodejs.org\nFFmpeg (LGPL build), https://ffmpeg.org, built by https://github.com/BtbN/FFmpeg-Builds\nuv %s, https://github.com/astral-sh/uv\n' $node $uv > "$app/licenses/README.txt"
cp -r "$root"/{server.js,jobs.js,link.js,separate.py,package.json,README.md,LICENSE,public} "$app/"; install -m755 "$here/repressed.sh" "$app/repressed"; cp "$here/repressed.png" "$app/"

# the folder layout shared by the .deb, AppImage and Flatpak; $1: where it goes, $2: where the app itself lives
tree() {
  mkdir -p "$1$2" "$1/share/applications" "$1/share/metainfo" "$1/share/icons/hicolor/512x512/apps" "$1/share/icons/hicolor/256x256/apps" "$1/bin"; cp -a "$app/." "$1$2/"
  cp "$here/$id.desktop" "$1/share/applications/"; sed "s/@VERSION@/$version/; s/@DATE@/$(date +%F)/" "$here/$id.metainfo.xml" > "$1/share/metainfo/$id.metainfo.xml"
  cp "$here/repressed.png" "$1/share/icons/hicolor/512x512/apps/$id.png"; cp "$here/repressed-256.png" "$1/share/icons/hicolor/256x256/apps/$id.png"; ln -s "..$2/repressed" "$1/bin/repressed"
}
tar cJf "$dist/RePressed-Linux-x86_64.tar.xz" -C "$dist" RePressed &

tree "$tmp/AppDir/usr" /lib/repressed; cd "$tmp/AppDir"; ln -s usr/bin/repressed AppRun; cp "$here/$id.desktop" .; cp "$here/repressed-256.png" $id.png; cd "$tmp"
chmod +x appimagetool; ARCH=x86_64 VERSION=$version ./appimagetool --appimage-extract-and-run --no-appstream --runtime-file runtime AppDir "$dist/RePressed-x86_64.AppImage" > appimage.log 2>&1 || { cat appimage.log; exit 1; }

if command -v dpkg-deb > /dev/null; then
  tree "$tmp/deb/usr" /lib/repressed; mkdir "$tmp/deb/DEBIAN"
  printf 'Package: repressed\nVersion: %s\nArchitecture: amd64\nMaintainer: metalmike17 <279931059+metalmike17@users.noreply.github.com>\nSection: sound\nPriority: optional\nDepends: libc6 (>= 2.28), libstdc++6, xdg-utils\nHomepage: https://github.com/metalmike17/RePressed\nInstalled-Size: %s\nDescription: Master an album, swap the mic, scratch the vocal\n A studio rack and a pair of turntables for the music you already have.\n Everything runs on your own computer.\n' "$version" "$(du -sk "$tmp/deb/usr" | cut -f1)" > "$tmp/deb/DEBIAN/control"
  dpkg-deb --root-owner-group -Zxz --build "$tmp/deb" "$dist/repressed_amd64.deb" > /dev/null
fi
if command -v flatpak > /dev/null && flatpak info org.freedesktop.Platform//25.08 org.freedesktop.Sdk//25.08 > /dev/null 2>&1 || [ -n "${FLATPAK:-}" ]; then
  flatpak build-init "$tmp/flat" $id org.freedesktop.Sdk org.freedesktop.Platform 25.08; tree "$tmp/flat/files" /lib/repressed
  flatpak build-finish "$tmp/flat" --command=repressed --share=network --device=dri --filesystem=~/Music:create   # the phone and the browser window reach it over the network
  flatpak build-export "$tmp/repo" "$tmp/flat" > /dev/null; flatpak build-bundle "$tmp/repo" "$dist/RePressed.flatpak" $id --runtime-repo=https://dl.flathub.org/repo/flathub.flatpakrepo
fi
wait; rm -rf "$tmp"; ls -lh "$dist" | awk 'NR>1 {print $5, $9}'
