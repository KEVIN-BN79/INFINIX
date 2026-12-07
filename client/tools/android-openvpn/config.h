/* Hand-written config.h for building official OpenVPN 2.6.x for Android (bionic, NDK r28+) with
 * tools/build-android-openvpn.ps1. Stands in for the autoconf output (no shell/autotools on the build host).
 * Target: TARGET_ANDROID (VpnService: tun fd, routes, DNS and socket protect go through the management socket,
 * see doc/android.txt in the OpenVPN source). Crypto: mbed TLS 3.6 LTS. Compression: LZ4 + LZO (decompress old
 * servers' traffic; compression itself is refused by the app's config, see OpenVpnEngine.kt). */
#ifndef INFINIX_OPENVPN_ANDROID_CONFIG_H
#define INFINIX_OPENVPN_ANDROID_CONFIG_H

#define PACKAGE "openvpn"
#define PACKAGE_NAME "OpenVPN"
#define PACKAGE_TARNAME "openvpn"
#define PACKAGE_VERSION OVPN_VERSION_STRING
#define PACKAGE_STRING "OpenVPN " OVPN_VERSION_STRING
#define PACKAGE_BUGREPORT "openvpn-users@lists.sourceforge.net"
#define PACKAGE_URL ""
#define VERSION PACKAGE_VERSION
#define CONFIGURE_DEFINES "enable_management=yes enable_lz4=yes enable_lzo=yes crypto=mbedtls target=android"

#define TARGET_ANDROID 1
#define TARGET_PREFIX "L"
/* TARGET_ALIAS, OPENVPN_VERSION_MAJOR/MINOR/PATCH and OVPN_VERSION_STRING are passed with -D by the build script */

#define ENABLE_CRYPTO_MBEDTLS 1
#define ENABLE_MANAGEMENT 1
#define ENABLE_LZ4 1
#define ENABLE_LZO 1
#define ENABLE_FRAGMENT 1

#define HAVE_MBEDTLS_SSL_SET_EXPORT_KEYS_CB 1
#define HAVE_MBEDTLS_SSL_TLS_PRF 1
#define HAVE_MBEDTLS_PSA_CRYPTO_H 1
#define HAVE_EXPORT_KEYING_MATERIAL 1

#define HAVE_LZ4_H 1
#define HAVE_LIBLZ4 1
#define HAVE_LZO_LZO1X_H 1
#define HAVE_LZO_LZOUTIL_H 1

#define STDC_HEADERS 1
#define HAVE_ANONYMOUS_UNION_SUPPORT 1
#define HAVE_ARPA_INET_H 1
#define HAVE_DLFCN_H 1
#define HAVE_ERR_H 1
#define HAVE_FCNTL_H 1
#define HAVE_GRP_H 1
#define HAVE_INTTYPES_H 1
#define HAVE_LIBGEN_H 1
#define HAVE_LINUX_ERRQUEUE_H 1
#define HAVE_LINUX_IF_TUN_H 1
#define HAVE_LINUX_SOCKIOS_H 1
#define HAVE_LINUX_TYPES_H 1
#define HAVE_NETDB_H 1
#define HAVE_NETINET_IN_H 1
#define HAVE_NETINET_IN_SYSTM_H 1
#define HAVE_NETINET_IP_H 1
#define HAVE_NETINET_TCP_H 1
#define HAVE_NET_IF_H 1
#define HAVE_POLL_H 1
#define HAVE_PWD_H 1
#define HAVE_RESOLV_H 1
#define HAVE_STDINT_H 1
#define HAVE_STDIO_H 1
#define HAVE_STDLIB_H 1
#define HAVE_STRINGS_H 1
#define HAVE_STRING_H 1
#define HAVE_SYSLOG_H 1
#define HAVE_SYS_EPOLL_H 1
#define HAVE_SYS_FILE_H 1
#define HAVE_SYS_INOTIFY_H 1
#define HAVE_SYS_IOCTL_H 1
#define HAVE_SYS_MMAN_H 1
#define HAVE_SYS_SOCKET_H 1
#define HAVE_SYS_STAT_H 1
#define HAVE_SYS_TIME_H 1
#define HAVE_SYS_TYPES_H 1
#define HAVE_SYS_UIO_H 1
#define HAVE_SYS_UN_H 1
#define HAVE_SYS_WAIT_H 1
#define HAVE_TERMIOS_H 1
#define HAVE_UNISTD_H 1

#define HAVE_ACCESS 1
#define HAVE_BASENAME 1
#define HAVE_CHDIR 1
#define HAVE_CHROOT 1
#define HAVE_DAEMON 1
#define HAVE_DIRNAME 1
#define HAVE_DUP 1
#define HAVE_DUP2 1
#define HAVE_EPOLL_CREATE 1
#define HAVE_EXECVE 1
#define HAVE_FLOCK 1
#define HAVE_FORK 1
#define HAVE_WORKING_FORK 1
#define HAVE_FTRUNCATE 1
#define HAVE_GETGRNAM 1
#define HAVE_GETPWNAM 1
#define HAVE_GETRLIMIT 1
#define HAVE_GETTIMEOFDAY 1
#define HAVE_MLOCKALL 1
#define HAVE_NICE 1
#define HAVE_OPENLOG 1
#define HAVE_READV 1
#define HAVE_RECVMSG 1
#define HAVE_SENDMSG 1
#define HAVE_SETGID 1
#define HAVE_SETGROUPS 1
#define HAVE_SETSID 1
#define HAVE_SETUID 1
#define HAVE_STRSEP 1
#define HAVE_SYSLOG 1
#define HAVE_SYSTEM 1
#define HAVE_TIME 1
#define HAVE_WRITEV 1

#define HAVE_CMSGHDR 1
#define HAVE_MSGHDR 1
#define HAVE_IN_PKTINFO 1
#define HAVE_IPI_SPEC_DST 1
#define HAVE_IN_ADDR_T 1
#define HAVE_IN_PORT_T 1
#define HAVE_IPHDR 1
#define HAVE_SA_FAMILY_T 1
#define HAVE_DECL_SIGHUP 1
#define HAVE_DECL_SIGINT 1
#define HAVE_DECL_SIGTERM 1
#define HAVE_DECL_SIGUSR1 1
#define HAVE_DECL_SIGUSR2 1
#define HAVE_DECL_SO_MARK 1
#define HAVE_DECL_TUNSETPERSIST 1

#define IFCONFIG_PATH "/system/bin/ifconfig"
#define IPROUTE_PATH "/system/bin/ip"
#define ROUTE_PATH "/system/bin/route"

#define SIZEOF_UNSIGNED_INT 4
#define SIZEOF_UNSIGNED_LONG __SIZEOF_LONG__

#endif
