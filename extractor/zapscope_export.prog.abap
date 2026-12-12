*&---------------------------------------------------------------------*
*& Report ZAPSCOPE_EXPORT
*&---------------------------------------------------------------------*
*& Saves the source of custom programs, function groups, classes and
*& interfaces as files on the PC, in a layout that zapscope reads.
*& https://github.com/ozgursarioglan/zapscope
*&
*& Read-only: it selects from TADIR, TRDIR and TSTC, reads source with
*& READ REPORT and writes files through the SAP GUI. It changes nothing
*& in the system and creates no objects besides this report itself.
*& An object is exported only if the user may display it (S_DEVELOP,
*& activity 03).
*&
*& Install: create an executable program in SE38 (a local object in
*& $TMP is enough), paste this source and activate. Run it in the
*& foreground, because the files are written through the SAP GUI.
*&
*& Written for NetWeaver 7.00 and later. Licensed under Apache-2.0.
*&---------------------------------------------------------------------*
REPORT zapscope_export.

TYPE-POOLS abap.

TABLES tadir.

TYPES: BEGIN OF ty_object,
         object   TYPE tadir-object,
         obj_name TYPE tadir-obj_name,
         devclass TYPE tadir-devclass,
         author   TYPE tadir-author,
       END OF ty_object,
       ty_objects TYPE STANDARD TABLE OF ty_object WITH DEFAULT KEY,
       ty_line    TYPE c LENGTH 255,
       ty_source  TYPE STANDARD TABLE OF ty_line WITH DEFAULT KEY,
       ty_lines   TYPE STANDARD TABLE OF string WITH DEFAULT KEY,
       ty_names   TYPE STANDARD TABLE OF sobj_name WITH DEFAULT KEY,
       BEGIN OF ty_program,
         name TYPE tstc-pgmna,
       END OF ty_program,
       ty_programs TYPE STANDARD TABLE OF ty_program WITH DEFAULT KEY,
       BEGIN OF ty_transaction,
         tcode TYPE tstc-tcode,
         pgmna TYPE tstc-pgmna,
       END OF ty_transaction,
       ty_transactions TYPE STANDARD TABLE OF ty_transaction WITH DEFAULT KEY.

CONSTANTS: gc_pool_length  TYPE i VALUE 30,
           gc_manifest     TYPE string VALUE 'zapscope-manifest.tsv',
           gc_transactions TYPE string VALUE 'zapscope-transactions.tsv'.

DATA: gv_dir       TYPE string,
      gv_separator TYPE c LENGTH 1,
      gv_tab       TYPE c LENGTH 1,
      gv_newline   TYPE c LENGTH 1,
      gt_manifest  TYPE ty_lines,
      gt_programs  TYPE ty_programs,
      gv_objects   TYPE i,
      gv_files     TYPE i,
      gv_denied    TYPE i,
      gv_empty     TYPE i,
      gv_failed    TYPE i.

SELECTION-SCREEN BEGIN OF LINE.
SELECTION-SCREEN COMMENT 1(31) c_name FOR FIELD s_name.
SELECT-OPTIONS s_name FOR tadir-obj_name.
SELECTION-SCREEN END OF LINE.

SELECTION-SCREEN BEGIN OF LINE.
SELECTION-SCREEN COMMENT 1(31) c_devc FOR FIELD s_devc.
SELECT-OPTIONS s_devc FOR tadir-devclass.
SELECTION-SCREEN END OF LINE.

SELECTION-SCREEN BEGIN OF LINE.
SELECTION-SCREEN COMMENT 1(31) c_dir FOR FIELD p_dir.
PARAMETERS p_dir TYPE rlgrap-filename LOWER CASE OBLIGATORY.
SELECTION-SCREEN END OF LINE.

INITIALIZATION.
  c_name = 'Object name'.
  c_devc = 'Package'.
  c_dir  = 'Target folder on this PC'.
  PERFORM default_names.

AT SELECTION-SCREEN ON VALUE-REQUEST FOR p_dir.
  PERFORM browse_folder.

START-OF-SELECTION.
  PERFORM run.

*&---------------------------------------------------------------------*
*& Customer names: Z and Y, and the module pools SAPMZ, SAPMY with their
*& includes MZ, MY. Add a namespace such as /ABC/* on the screen.
*&---------------------------------------------------------------------*
FORM default_names.
  s_name-sign = 'I'.
  s_name-option = 'CP'.
  s_name-low = 'Z*'.
  APPEND s_name.
  s_name-low = 'Y*'.
  APPEND s_name.
  s_name-low = 'SAPMZ*'.
  APPEND s_name.
  s_name-low = 'SAPMY*'.
  APPEND s_name.
  s_name-low = 'MZ*'.
  APPEND s_name.
  s_name-low = 'MY*'.
  APPEND s_name.
ENDFORM.

FORM browse_folder.
  DATA lv_folder TYPE string.

  cl_gui_frontend_services=>directory_browse(
    CHANGING
      selected_folder = lv_folder
    EXCEPTIONS
      OTHERS          = 1 ).
  IF sy-subrc = 0 AND lv_folder IS NOT INITIAL.
    p_dir = lv_folder.
  ENDIF.
ENDFORM.

FORM run.
  DATA: lt_objects TYPE ty_objects,
        ls_object  TYPE ty_object,
        lv_total   TYPE i,
        lv_length  TYPE i,
        lv_last    TYPE i,
        lv_line    TYPE string,
        lv_text    TYPE string,
        lv_ok      TYPE abap_bool.

  gv_tab = cl_abap_char_utilities=>horizontal_tab.
  gv_newline = cl_abap_char_utilities=>newline.

  gv_dir = p_dir.
  cl_gui_frontend_services=>get_file_separator(
    CHANGING
      file_separator = gv_separator
    EXCEPTIONS
      OTHERS         = 1 ).
  IF sy-subrc <> 0 OR gv_separator IS INITIAL.
    gv_separator = '\'.
  ENDIF.
  lv_length = strlen( gv_dir ).
  IF lv_length > 1.
    lv_last = lv_length - 1.
    IF gv_dir+lv_last(1) = gv_separator.
      gv_dir = gv_dir(lv_last).
    ENDIF.
  ENDIF.

  SELECT object obj_name devclass author FROM tadir
    INTO TABLE lt_objects
    WHERE pgmid = 'R3TR'
      AND object IN ('PROG', 'FUGR', 'CLAS', 'INTF')
      AND obj_name IN s_name
      AND devclass IN s_devc
      AND delflag = space.
  IF lt_objects IS INITIAL.
    MESSAGE 'No objects match the selection.' TYPE 'S'.
    RETURN.
  ENDIF.
  SORT lt_objects BY object obj_name.
  DESCRIBE TABLE lt_objects LINES lv_total.

  CONCATENATE 'object_type' 'object_name' 'package' 'author' 'include' 'file'
    INTO lv_line SEPARATED BY gv_tab.
  APPEND lv_line TO gt_manifest.

  LOOP AT lt_objects INTO ls_object.
    PERFORM progress USING sy-tabix lv_total.
    AUTHORITY-CHECK OBJECT 'S_DEVELOP'
      ID 'DEVCLASS' FIELD ls_object-devclass
      ID 'OBJTYPE'  FIELD ls_object-object
      ID 'OBJNAME'  FIELD ls_object-obj_name
      ID 'P_GROUP'  DUMMY
      ID 'ACTVT'    FIELD '03'.
    IF sy-subrc <> 0.
      gv_denied = gv_denied + 1.
      CONTINUE.
    ENDIF.
    gv_objects = gv_objects + 1.
    CASE ls_object-object.
      WHEN 'PROG'.
        PERFORM export_program USING ls_object.
      WHEN 'FUGR'.
        PERFORM export_function_group USING ls_object.
      WHEN 'CLAS'.
        PERFORM export_class USING ls_object 'clas'.
      WHEN 'INTF'.
        PERFORM export_class USING ls_object 'intf'.
    ENDCASE.
  ENDLOOP.

  PERFORM export_transactions.
  CONCATENATE LINES OF gt_manifest INTO lv_text SEPARATED BY gv_newline.
  CONCATENATE lv_text gv_newline INTO lv_text.
  PERFORM save USING gc_manifest lv_text CHANGING lv_ok.
  PERFORM show_result USING lv_total.
ENDFORM.

FORM progress USING iv_index TYPE i iv_total TYPE i.
  DATA: lv_rest    TYPE i,
        lv_percent TYPE i,
        lv_text    TYPE c LENGTH 60,
        lv_done    TYPE c LENGTH 12,
        lv_all     TYPE c LENGTH 12.

  lv_rest = iv_index MOD 25.
  IF lv_rest <> 1.
    RETURN.
  ENDIF.
  lv_percent = iv_index * 100 / iv_total.
  WRITE iv_index TO lv_done LEFT-JUSTIFIED.
  WRITE iv_total TO lv_all LEFT-JUSTIFIED.
  CONCATENATE 'Exporting object' lv_done 'of' lv_all INTO lv_text SEPARATED BY space.
  CALL FUNCTION 'SAPGUI_PROGRESS_INDICATOR'
    EXPORTING
      percentage = lv_percent
      text       = lv_text.
ENDFORM.

*&---------------------------------------------------------------------*
*& A name as a file name: lower case, "/" of a namespace as "#".
*&---------------------------------------------------------------------*
FORM file_stem USING iv_name TYPE csequence CHANGING cv_stem TYPE string.
  cv_stem = iv_name.
  TRANSLATE cv_stem TO LOWER CASE.
  REPLACE ALL OCCURRENCES OF '/' IN cv_stem WITH '#'.
ENDFORM.

FORM export_program USING is_object TYPE ty_object.
  DATA: lv_include TYPE sy-repid,
        lv_stem    TYPE string,
        lv_file    TYPE string,
        ls_program TYPE ty_program.

  lv_include = is_object-obj_name.
  PERFORM file_stem USING is_object-obj_name CHANGING lv_stem.
  CONCATENATE lv_stem '.prog.abap' INTO lv_file.
  PERFORM export_include USING is_object lv_include lv_file.
  ls_program-name = is_object-obj_name.
  APPEND ls_program TO gt_programs.
ENDFORM.

*&---------------------------------------------------------------------*
*& The main program SAPL<group> and its includes L<group>*. With a
*& namespace: /NS/SAPL<group> and /NS/L<group>*.
*&---------------------------------------------------------------------*
FORM export_function_group USING is_object TYPE ty_object.
  DATA: lv_group     TYPE string,
        lv_namespace TYPE string,
        lv_offset    TYPE i,
        lv_main      TYPE sy-repid,
        lv_prefix    TYPE string,
        lv_length    TYPE i,
        lt_includes  TYPE ty_names,
        lv_name      TYPE sobj_name,
        lv_include   TYPE sy-repid,
        lv_stem      TYPE string,
        lv_part      TYPE string,
        lv_file      TYPE string,
        ls_program   TYPE ty_program.

  lv_group = is_object-obj_name.
  IF lv_group(1) = '/'.
    FIND FIRST OCCURRENCE OF '/' IN SECTION OFFSET 1 OF lv_group MATCH OFFSET lv_offset.
    IF sy-subrc = 0.
      lv_offset = lv_offset + 1.
      lv_namespace = lv_group(lv_offset).
      lv_group = lv_group+lv_offset.
    ENDIF.
  ENDIF.
  CONCATENATE lv_namespace 'SAPL' lv_group INTO lv_main.
  CONCATENATE lv_namespace 'L' lv_group INTO lv_prefix.
  lv_length = strlen( lv_prefix ).

  CALL FUNCTION 'RS_GET_ALL_INCLUDES'
    EXPORTING
      program      = lv_main
    TABLES
      includetab   = lt_includes
    EXCEPTIONS
      not_existent = 1
      no_program   = 2
      OTHERS       = 3.
  IF sy-subrc <> 0.
    gv_empty = gv_empty + 1.
    RETURN.
  ENDIF.
  lv_name = lv_main.
  INSERT lv_name INTO lt_includes INDEX 1.

  PERFORM file_stem USING is_object-obj_name CHANGING lv_stem.
  LOOP AT lt_includes INTO lv_name.
    " Includes that belong to other objects are exported with those objects.
    IF lv_name <> lv_main.
      IF strlen( lv_name ) <= lv_length.
        CONTINUE.
      ENDIF.
      IF lv_name(lv_length) <> lv_prefix.
        CONTINUE.
      ENDIF.
    ENDIF.
    lv_include = lv_name.
    PERFORM file_stem USING lv_name CHANGING lv_part.
    CONCATENATE lv_stem '.fugr.' lv_part '.abap' INTO lv_file.
    PERFORM export_include USING is_object lv_include lv_file.
  ENDLOOP.
  ls_program-name = lv_main.
  APPEND ls_program TO gt_programs.
ENDFORM.

*&---------------------------------------------------------------------*
*& A class or interface is stored as includes whose names start with
*& the object name, padded to 30 characters with "=". Each include is
*& written as its own file: <name>.clas.<suffix>.abap.
*&---------------------------------------------------------------------*
FORM export_class USING is_object TYPE ty_object iv_kind TYPE csequence.
  DATA: lv_pool    TYPE c LENGTH 30,
        lv_pattern TYPE c LENGTH 31,
        lt_names   TYPE ty_names,
        lv_name    TYPE sobj_name,
        lv_include TYPE sy-repid,
        lv_suffix  TYPE string,
        lv_stem    TYPE string,
        lv_file    TYPE string.

  lv_pool = is_object-obj_name.
  TRANSLATE lv_pool USING ' ='.
  CONCATENATE lv_pool '%' INTO lv_pattern.
  SELECT name FROM trdir INTO TABLE lt_names WHERE name LIKE lv_pattern.
  IF lt_names IS INITIAL.
    gv_empty = gv_empty + 1.
    RETURN.
  ENDIF.
  SORT lt_names.

  PERFORM file_stem USING is_object-obj_name CHANGING lv_stem.
  LOOP AT lt_names INTO lv_name.
    " "_" in the pattern matches any character, so compare the name again.
    IF lv_name(gc_pool_length) <> lv_pool.
      CONTINUE.
    ENDIF.
    lv_suffix = lv_name+gc_pool_length.
    " CP and IP only pull the other includes together; CT is generated.
    IF lv_suffix = 'CP' OR lv_suffix = 'IP' OR lv_suffix = 'CT' OR lv_suffix IS INITIAL.
      CONTINUE.
    ENDIF.
    TRANSLATE lv_suffix TO LOWER CASE.
    IF lv_suffix = 'iu'.
      CONCATENATE lv_stem '.' iv_kind '.abap' INTO lv_file.
    ELSE.
      CONCATENATE lv_stem '.' iv_kind '.' lv_suffix '.abap' INTO lv_file.
    ENDIF.
    lv_include = lv_name.
    PERFORM export_include USING is_object lv_include lv_file.
  ENDLOOP.
ENDFORM.

FORM export_include USING is_object TYPE ty_object iv_include TYPE sy-repid iv_file TYPE string.
  DATA: lt_source TYPE ty_source,
        lv_text   TYPE string,
        lv_line   TYPE string,
        lv_ok     TYPE abap_bool.

  READ REPORT iv_include INTO lt_source.
  IF sy-subrc <> 0 OR lt_source IS INITIAL.
    gv_empty = gv_empty + 1.
    RETURN.
  ENDIF.
  CONCATENATE LINES OF lt_source INTO lv_text SEPARATED BY gv_newline.
  CONCATENATE lv_text gv_newline INTO lv_text.
  PERFORM save USING iv_file lv_text CHANGING lv_ok.
  IF lv_ok = abap_false.
    RETURN.
  ENDIF.
  CONCATENATE is_object-object is_object-obj_name is_object-devclass is_object-author iv_include iv_file
    INTO lv_line SEPARATED BY gv_tab.
  APPEND lv_line TO gt_manifest.
ENDFORM.

*&---------------------------------------------------------------------*
*& The transactions that start an exported program, so that usage data
*& recorded per transaction can be tied to the program.
*&---------------------------------------------------------------------*
FORM export_transactions.
  DATA: lt_transactions TYPE ty_transactions,
        ls_transaction  TYPE ty_transaction,
        lt_lines        TYPE ty_lines,
        lv_text         TYPE string,
        lv_line         TYPE string,
        lv_ok           TYPE abap_bool.

  IF gt_programs IS INITIAL.
    RETURN.
  ENDIF.
  SORT gt_programs BY name.
  DELETE ADJACENT DUPLICATES FROM gt_programs COMPARING name.
  SELECT tcode pgmna FROM tstc
    INTO TABLE lt_transactions
    FOR ALL ENTRIES IN gt_programs
    WHERE pgmna = gt_programs-name.
  IF lt_transactions IS INITIAL.
    RETURN.
  ENDIF.
  SORT lt_transactions BY tcode.

  CONCATENATE 'tcode' 'program' INTO lv_line SEPARATED BY gv_tab.
  APPEND lv_line TO lt_lines.
  LOOP AT lt_transactions INTO ls_transaction.
    CONCATENATE ls_transaction-tcode ls_transaction-pgmna INTO lv_line SEPARATED BY gv_tab.
    APPEND lv_line TO lt_lines.
  ENDLOOP.
  CONCATENATE LINES OF lt_lines INTO lv_text SEPARATED BY gv_newline.
  CONCATENATE lv_text gv_newline INTO lv_text.
  PERFORM save USING gc_transactions lv_text CHANGING lv_ok.
ENDFORM.

*&---------------------------------------------------------------------*
*& Writes text as a UTF-8 file into the target folder.
*&---------------------------------------------------------------------*
FORM save USING iv_file TYPE string iv_text TYPE string CHANGING cv_ok TYPE abap_bool.
  DATA: lo_convert TYPE REF TO cl_abap_conv_out_ce,
        lv_xstring TYPE xstring,
        lt_binary  TYPE solix_tab,
        lv_length  TYPE i,
        lv_path    TYPE string.

  cv_ok = abap_false.
  TRY.
      lo_convert = cl_abap_conv_out_ce=>create( encoding = 'UTF-8' ).
      lo_convert->convert(
        EXPORTING
          data   = iv_text
        IMPORTING
          buffer = lv_xstring ).
    CATCH cx_root.
      gv_failed = gv_failed + 1.
      RETURN.
  ENDTRY.

  CALL FUNCTION 'SCMS_XSTRING_TO_BINARY'
    EXPORTING
      buffer        = lv_xstring
    IMPORTING
      output_length = lv_length
    TABLES
      binary_tab    = lt_binary.

  CONCATENATE gv_dir gv_separator iv_file INTO lv_path.
  cl_gui_frontend_services=>gui_download(
    EXPORTING
      bin_filesize = lv_length
      filename     = lv_path
      filetype     = 'BIN'
    CHANGING
      data_tab     = lt_binary
    EXCEPTIONS
      OTHERS       = 1 ).
  IF sy-subrc <> 0.
    gv_failed = gv_failed + 1.
    RETURN.
  ENDIF.
  gv_files = gv_files + 1.
  cv_ok = abap_true.
ENDFORM.

FORM show_result USING iv_total TYPE i.
  WRITE: / 'zapscope export'.
  SKIP.
  WRITE: / 'Objects selected:', iv_total.
  WRITE: / 'Objects exported:', gv_objects.
  WRITE: / 'Files written:', gv_files.
  WRITE: / 'Target folder:', gv_dir.
  SKIP.
  IF gv_denied > 0.
    WRITE: / 'Not exported, no display authorization (S_DEVELOP 03):', gv_denied.
  ENDIF.
  IF gv_empty > 0.
    WRITE: / 'Objects or includes without readable source:', gv_empty.
  ENDIF.
  IF gv_failed > 0.
    WRITE: / 'Files that could not be written:', gv_failed.
  ENDIF.
  SKIP.
  WRITE: / 'Not included: modifications of SAP code, user exits in SAP includes,'.
  WRITE: / 'Smart Forms, enhancement implementations, dictionary objects.'.
ENDFORM.
