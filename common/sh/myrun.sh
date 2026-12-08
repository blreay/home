#!/bin/bash
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/mycommon.sh"

typeset -a g_mandatory_utilities=(ssh cloudcli-ssh)
typeset g_bashrc_ant="${HOME}/.bashrc.ant"
## pre-declare so machine ID lookups stay safe under nounset even if the file lacks them
typeset -A g_devhost_sessions=()
typeset -A g_aone_sessions=()

function my_show_usage {
    cat - <<EOF
Usage: ${g_appname_short} -m machine_id[,machine_id...] -c "command"
    -m : machine ID(s), comma separated to run on multiple machines
         plain Linux hosts : keys of g_devhost_sessions in ${g_bashrc_ant}
                             entry format "<hostname> <port> <user>"
         aonecli containers: keys of g_aone_sessions in ${g_bashrc_ant} (session name)
    -c : command to execute on each machine
Example:
    ${g_appname_short} -m aone1 -c "echo AAABBB"
    ${g_appname_short} -m vm03 -c "echo AAABBB"
    ${g_appname_short} -m aone1,aone2,vm03 -c "uptime"
EOF
}

######## write your own logic #####################
function my_entry {
    typeset machines="" cmd="" ch="" m=""
    typeset -i failed=0

    unset OPTIND
    while getopts :m:c:h ch "$@"; do
        case $ch in
            m) machines="${OPTARG}";;
            c) cmd="${OPTARG}";;
            h) my_show_usage; return 0;;
            :) ERR "option -${ch} requires an argument"; my_show_usage; return 1;;
            \?)
                ## a dash-word inside the -c command (e.g. "echo -n hi") is re-split by
                ## the framework and looks like an option; once -c was given, treat it
                ## as the start of the command tail, otherwise it is a real typo
                if [[ -n "${cmd}" ]]; then
                    cmd="${cmd} -${OPTARG}"
                    break
                fi
                ERR "unknown option -${OPTARG}"; my_show_usage; return 1;;
        esac
    done

    ## The framework main() forwards args with an unquoted $@, and this bash build
    ## re-splits such words, so -c "echo AAABBB" arrives as -c echo + AAABBB.
    ## Rejoin every leftover word (from getopts on) into the -c command. This also
    ## allows the unquoted form: myrun.sh -m vm04 -c echo AAABBB
    if [[ ${OPTIND} -le ${#} ]]; then
        typeset -a rest=("${@:OPTIND}")
        [[ ${#rest[@]} -gt 0 ]] && {
            [[ -n "${cmd}" ]] && cmd="${cmd} ${rest[*]}" || cmd="${rest[*]}"
        }
    fi
    machines="${machines// /}"

    [[ -n "${machines}" ]] || { ERR "-m <machine_id> is required"; my_show_usage; return 1; }
    [[ -n "${cmd}" ]] || { ERR "-c <command> is required"; my_show_usage; return 1; }

    if [[ ! -r "${g_bashrc_ant}" ]]; then
        ERR "${g_bashrc_ant} not readable, cannot resolve machine IDs"
        return 1
    fi
    ## bashrc.ant references env vars that may be unset (e.g. AONED_WORKSPACE at line 36),
    ## and defines "function mycloudcli-ssh" whose dash name is fatal under `set -o posix`,
    ## so relax both nounset and posix only around the source and restore them right after
    typeset rc=0
    set +u
    set +o posix
    source "${g_bashrc_ant}"
    rc=$?
    set -o posix
    set -u
    [[ ${rc} -eq 0 ]] || { ERR "failed to source ${g_bashrc_ant}, RET=${rc}"; return ${rc}; }

    for m in ${machines//,/ }; do
        typeset rc=0
        if [[ -n "${g_devhost_sessions[${m}]+x}" ]]; then
            ## entry format: "<hostname> <port> <user>"
            typeset -a info=()
            read -r -a info <<< "${g_devhost_sessions[${m}]}"
            if [[ ${#info[@]} -lt 3 ]]; then
                ERR "bad g_devhost_sessions entry for '${m}': '${g_devhost_sessions[${m}]}' (expect '<hostname> <port> <user>')"
                rc=255
            else
                typeset host="${info[0]}" port="${info[1]}" user="${info[2]}"
                MSG "=== [${m}] devhost ${user}@${host} port=${port} ==="
                DBG "run: ${g_apppath}/myssh.sh -p ${port} ${user}@${host} ${cmd}"
                "${g_apppath}/myssh.sh" -p "${port}" "${user}@${host}" "${cmd}"
                rc=$?
            fi
        elif [[ -n "${g_aone_sessions[${m}]+x}" ]]; then
            typeset session="${g_aone_sessions[${m}]}"
            MSG "=== [${m}] aonecli session=${session} ==="
            DBG "run: cloudcli-ssh -s ${session} -e ${cmd};exit"
            cloudcli-ssh -s "${session}" -e "${cmd};exit"
            rc=$?
        else
            ERR "machine ID '${m}' not found in g_devhost_sessions or g_aone_sessions (${g_bashrc_ant})"
            rc=255
        fi
        [[ ${rc} -ne 0 ]] && failed=$((failed + 1))
    done

    [[ ${failed} -eq 0 ]] || { ERR "${failed} machine(s) failed"; return 1; }
    return 0
}

###########################################
main ${@:+"$@"}
