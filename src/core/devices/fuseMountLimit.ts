/**
 * Whether what a command printed there says FUSE refused it one more mount
 * (#775). A Linux AppImage mounts itself with FUSE before its app starts;
 * once that user holds as many FUSE mounts as `mount_max` in
 * /etc/fuse.conf allows (1000 by default), `fusermount` and `fusermount3`
 * refuse the next with this fixed message on stderr, and the AppImage ends
 * with 127 before its app could say anything.
 */
export function fuseMountLimit(stderr: string): boolean {
  // i18n-exempt: fusermount's own words, matched, never shown to a person.
  return stderr.includes("too many FUSE filesystems mounted");
}
